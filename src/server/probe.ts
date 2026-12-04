import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import tls from 'node:tls';
import type { DetailedPeerCertificate } from 'node:tls';
import { normalizeDomain, selectSafeIps } from '../shared/domain.js';
import { rankingDayStart } from '../shared/leaderboard.js';
import { scoringVersionAt } from '../shared/scoringPolicy.js';
import type {
  CertInfo,
  CipherInfo,
  KeyExchangeInfo,
  ProbeError,
  ProbeResponse,
  ProbeResult,
} from '../shared/types.js';
import {
  evaluateVerdict,
  isHybridPqGroup,
  isPostQuantumGroup,
  isStaticRsaCipher,
} from '../shared/verdict.js';

const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const FORCE_REFRESH_COOLDOWN_MS = 30 * 1000; // 30 seconds per-domain refresh cooldown
const MAX_CACHE_ENTRIES = 500;
const MAX_CONCURRENT_PROBES = 12;
const MAX_RAW_DOMAIN_LENGTH = 300;
const TLS_TIMEOUT_MS = 5000;
const CLASSICAL_FALLBACK_TIMEOUT_MS = 2500;
const SECONDARY_IP_TIMEOUT_MS = 2500;
const MAX_PROBE_TARGETS = 2;
const MAX_LIVE_PROBE_BUDGET_MS = 9000;
const DNS_TIMEOUT_MS = 3500;

export const TLS_GROUPS = [
  '*X25519MLKEM768', 'SecP256r1MLKEM768', 'SecP384r1MLKEM1024',
  '*X25519', 'prime256v1', 'secp384r1', 'secp521r1', 'X448',
  'ffdhe2048', 'ffdhe3072', 'ffdhe4096', 'ffdhe6144', 'ffdhe8192',
].join(':');

export const CLASSICAL_TLS_GROUPS = [
  'X25519', 'prime256v1', 'secp384r1', 'secp521r1', 'X448',
].join(':');

interface CacheEntry {
  result: ProbeResult;
  fetchedAt: number;
  expiresAt: number;
}

const probeCache = new Map<string, CacheEntry>();
const inFlightProbes = new Map<string, Promise<ProbeResponse>>();
let activeLiveProbes = 0;

function getCachedResult(domain: string, options?: { forceRefresh?: boolean }): ProbeResult | null {
  const entry = probeCache.get(domain);
  if (!entry) return null;
  const now = Date.now();
  if (now > entry.expiresAt || Date.parse(entry.result.checkedAt) < rankingDayStart(now)
    || entry.result.verdict.scoringVersion !== scoringVersionAt(now)) {
    probeCache.delete(domain);
    return null;
  }
  if (options?.forceRefresh && now - entry.fetchedAt >= FORCE_REFRESH_COOLDOWN_MS) {
    return null;
  }
  return { ...entry.result, cached: true };
}

function setCachedResult(domain: string, result: ProbeResult): void {
  if (probeCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = probeCache.keys().next().value;
    if (oldestKey) probeCache.delete(oldestKey);
  }
  const now = Date.now();
  probeCache.set(domain, {
    result: { ...result, cached: false },
    fetchedAt: now,
    expiresAt: now + CACHE_TTL_MS,
  });
}

export function peekCachedProbe(
  rawDomain: string,
  options?: { forceRefresh?: boolean }
): boolean {
  if (!rawDomain || rawDomain.length > MAX_RAW_DOMAIN_LENGTH) return false;
  const normalized = normalizeDomain(rawDomain);
  if (!normalized.ok) return false;
  return getCachedResult(normalized.domain, options) !== null;
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label}_TIMEOUT`));
    }, ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function formatCurveName(namedCurve?: string): { label: string; bits: number | null } {
  if (!namedCurve) return { label: 'ECDSA', bits: null };
  const lower = namedCurve.toLowerCase();
  if (lower === 'prime256v1' || lower === 'secp256r1' || lower === 'p-256') {
    return { label: 'ECDSA P-256', bits: 256 };
  }
  if (lower === 'secp384r1' || lower === 'p-384') {
    return { label: 'ECDSA P-384', bits: 384 };
  }
  if (lower === 'secp521r1' || lower === 'p-521') {
    return { label: 'ECDSA P-521', bits: 521 };
  }
  return { label: `ECDSA ${namedCurve}`, bits: null };
}

function extractPublicKeyInfo(raw?: Buffer): {
  publicKeyType: CertInfo['publicKeyType'];
  publicKeyDetail: string;
  keyBits: number | null;
} {
  if (!raw || raw.length === 0) {
    return { publicKeyType: 'Unknown', publicKeyDetail: 'Unknown', keyBits: null };
  }
  try {
    const x509 = new crypto.X509Certificate(raw);
    const key = x509.publicKey;
    const keyType = key.asymmetricKeyType;
    const details = key.asymmetricKeyDetails ?? {};

    if (keyType === 'rsa' || keyType === 'rsa-pss') {
      const bits = typeof details.modulusLength === 'number' ? details.modulusLength : null;
      return {
        publicKeyType: 'RSA',
        publicKeyDetail: bits ? `RSA-${bits}` : 'RSA',
        keyBits: bits,
      };
    }

    if (keyType === 'ec') {
      const curve = formatCurveName(details.namedCurve);
      return {
        publicKeyType: 'ECDSA',
        publicKeyDetail: curve.label,
        keyBits: curve.bits,
      };
    }

    if (keyType === 'ed25519') {
      return { publicKeyType: 'Ed25519', publicKeyDetail: 'Ed25519', keyBits: 256 };
    }

    if (keyType === 'ed448') {
      return { publicKeyType: 'Ed448', publicKeyDetail: 'Ed448', keyBits: 448 };
    }

    if (typeof keyType === 'string' && /ml-?dsa|dilithium|slh/i.test(keyType)) {
      return {
        publicKeyType: 'ML-DSA',
        publicKeyDetail: keyType.toUpperCase(),
        keyBits: null,
      };
    }

    return {
      publicKeyType: 'Unknown',
      publicKeyDetail: keyType ? String(keyType) : 'Unknown',
      keyBits: null,
    };
  } catch {
    return { publicKeyType: 'Unknown', publicKeyDetail: 'Unknown', keyBits: null };
  }
}

function getCertField(obj: unknown, key: string): string | null {
  if (!obj || typeof obj !== 'object') return null;
  const val = (obj as Record<string, unknown>)[key];
  if (Array.isArray(val)) return val.length > 0 ? String(val[0]) : null;
  if (typeof val === 'string' && val.trim()) return val.trim();
  return null;
}

function isSelfSignedCertificate(raw?: Buffer): boolean {
  if (!raw) return false;
  try {
    const cert = new crypto.X509Certificate(raw);
    return cert.ca && cert.subject === cert.issuer && cert.verify(cert.publicKey);
  } catch {
    return false;
  }
}

export function extractCertChain(leafCert: DetailedPeerCertificate): CertInfo[] {
  const rawChain: DetailedPeerCertificate[] = [];
  const seen = new Set<string>();

  let current: DetailedPeerCertificate | undefined = leafCert;
  let guard = 0;

  while (current && Object.keys(current).length > 0 && guard < 10) {
    guard += 1;
    const fp = current.fingerprint256 || current.fingerprint || `${guard}-${current.serialNumber}`;
    if (seen.has(fp)) break;
    seen.add(fp);
    rawChain.push(current);

    const next: DetailedPeerCertificate | undefined = current.issuerCertificate;
    if (!next || next === current) break;
    const nextFp = next.fingerprint256 || next.fingerprint;
    if (nextFp && seen.has(nextFp)) break;
    current = next;
  }

  const now = Date.now();
  return rawChain.map((cert, idx): CertInfo => {
    const validFromMs = cert.valid_from ? Date.parse(cert.valid_from) : Number.NaN;
    const validToMs = cert.valid_to ? Date.parse(cert.valid_to) : Number.NaN;
    const hasValidFrom = Number.isFinite(validFromMs);
    const hasValidTo = Number.isFinite(validToMs);
    const daysRemaining = hasValidTo
      ? Math.floor((validToMs - now) / (1000 * 60 * 60 * 24))
      : 0;

    const subjectCN =
      getCertField(cert.subject, 'CN') ||
      getCertField(cert.subject, 'O') ||
      'Unknown Subject';
    const subjectO = getCertField(cert.subject, 'O');
    const issuerCN =
      getCertField(cert.issuer, 'CN') ||
      getCertField(cert.issuer, 'O') ||
      'Unknown Issuer';
    const issuerO = getCertField(cert.issuer, 'O');

    const role: CertInfo['role'] = idx === 0
      ? 'leaf'
      : idx === rawChain.length - 1 && isSelfSignedCertificate(cert.raw)
        ? 'root'
        : 'intermediate';

    const keyInfo = extractPublicKeyInfo(cert.raw);
    const sanEntries = cert.subjectaltname
      ? cert.subjectaltname
          .split(',')
          .map((s) => s.trim())
          .filter((s) => s.length > 0)
      : [];
    const sanCount = sanEntries.length;
    const sanList = sanEntries.slice(0, 12).map((entry) => entry.replace(/^DNS:/i, ''));

    return {
      role,
      subjectCN,
      subjectO,
      issuerCN,
      issuerO,
      validFrom: hasValidFrom ? new Date(validFromMs).toISOString() : '',
      validTo: hasValidTo ? new Date(validToMs).toISOString() : '',
      daysRemaining,
      publicKeyType: keyInfo.publicKeyType,
      publicKeyDetail: keyInfo.publicKeyDetail,
      keyBits: keyInfo.keyBits,
      sanCount,
      sanList,
      fingerprint256: cert.fingerprint256 || '',
    };
  });
}

export function buildKeyExchangeInfo(
  ephemeral: tls.EphemeralKeyInfo | object | null,
  protocol: string,
  cipherName: string,
): KeyExchangeInfo {
  if (!ephemeral || Object.keys(ephemeral).length === 0) {
    if (protocol === 'TLSv1.2' && isStaticRsaCipher(cipherName)) {
      return {
        name: 'RSA (Static)',
        type: 'RSA',
        size: null,
        isPostQuantum: false,
        isHybrid: false,
        summary: '静态 RSA 密钥交换',
      };
    }
    if (protocol === 'TLSv1.2' && /^TLS_ECDH_/i.test(cipherName)) {
      return {
        name: 'ECDH (Static)',
        type: 'ECDH',
        size: null,
        isPostQuantum: false,
        isHybrid: false,
        summary: '静态 ECDH 密钥交换（无前向保密）',
      };
    }
    return {
      name: 'Unknown',
      type: 'Unknown',
      size: null,
      isPostQuantum: false,
      isHybrid: false,
      summary: '未能读取协商密钥组',
    };
  }

  const rawType = 'type' in ephemeral && ephemeral.type ? String(ephemeral.type) : 'Unknown';
  const rawName =
    'name' in ephemeral && ephemeral.name
      ? String(ephemeral.name)
      : rawType === 'DH'
        ? `DHE-${'size' in ephemeral && ephemeral.size ? ephemeral.size : ''}`
        : rawType;
  const rawSize =
    'size' in ephemeral && typeof ephemeral.size === 'number' ? ephemeral.size : null;

  const isPq = protocol === 'TLSv1.3' && isPostQuantumGroup(rawName);
  const isHybrid = isPq && isHybridPqGroup(rawName);

  let summary: string;
  if (isPq && isHybrid) {
    summary = '后量子混合密钥交换';
  } else if (isPq) {
    summary = '纯后量子密钥交换';
  } else if (/x25519/i.test(rawName)) {
    summary = '现代椭圆曲线密钥交换（经典强安全，未抗量子）';
  } else if (/prime256v1|secp256r1|secp384r1|secp521r1/i.test(rawName)) {
    summary = 'NIST 椭圆曲线 ECDHE（经典强安全，未抗量子）';
  } else if (rawType === 'DH') {
    summary = `有限域 Diffie-Hellman（${rawSize ?? '?'} bit）`;
  } else {
    summary = `经典密钥交换（${rawType}）`;
  }

  return {
    name: rawName,
    type: rawType,
    size: rawSize,
    isPostQuantum: isPq,
    isHybrid,
    summary,
  };
}

function inferEdgeVendor(chain: CertInfo[], domain: string): string | null {
  const combined = chain
    .map((c) => `${c.subjectCN} ${c.subjectO ?? ''} ${c.issuerCN} ${c.issuerO ?? ''}`)
    .join(' ')
    .toLowerCase();

  if (combined.includes('cloudflare') || domain.endsWith('cloudflare.com')) {
    return 'Cloudflare Edge / CA';
  }
  if (combined.includes('google trust services') || combined.includes('gts ca')) {
    return 'Google Trust Services (常见于 Cloudflare / GCP)';
  }
  if (combined.includes('amazon') || combined.includes('aws')) {
    return 'Amazon Trust Services (AWS / CloudFront)';
  }
  if (combined.includes("let's encrypt") || combined.includes('isrg')) {
    return "Let's Encrypt (ACME 自动化证书)";
  }
  if (combined.includes('digicert') || combined.includes('geotrust') || combined.includes('rapidssl')) {
    return 'DigiCert / GeoTrust';
  }
  if (combined.includes('sectigo') || combined.includes('comodo')) {
    return 'Sectigo CA';
  }
  if (combined.includes('globalsign')) {
    return 'GlobalSign CA';
  }
  if (combined.includes('apple')) {
    return 'Apple PKI';
  }
  if (combined.includes('microsoft') || combined.includes('azure')) {
    return 'Microsoft Azure / Front Door';
  }
  if (combined.includes('zerossl')) {
    return 'ZeroSSL';
  }
  return chain[0]?.issuerO || chain[0]?.issuerCN || null;
}

export interface TlsHandshakeOptions {
  port?: number;
  ecdhCurve?: string;
  timeoutMs?: number;
}

export interface TlsHandshakeResult {
  protocol: string;
  keyExchange: KeyExchangeInfo;
  cipher: CipherInfo;
  alpn: string | null;
  authorized: boolean;
  authorizationError: string | null;
  latencyMs: number;
  chain: CertInfo[];
}

export function performTlsHandshake(
  safeIp: string,
  domain: string,
  options?: TlsHandshakeOptions
): Promise<TlsHandshakeResult> {
  return new Promise((resolve, reject) => {
    const startedAt = performance.now();
    let settled = false;
    const port = options?.port ?? 443;
    const ecdhCurve = options?.ecdhCurve ?? TLS_GROUPS;
    const timeoutMs = options?.timeoutMs ?? TLS_TIMEOUT_MS;

    const socket = tls.connect({
      host: safeIp,
      port,
      servername: domain,
      ecdhCurve,
      ALPNProtocols: ['h2', 'http/1.1'],
      rejectUnauthorized: false,
    });

    const cleanup = () => {
      socket.setTimeout(0);
      socket.removeAllListeners();
      socket.on('error', () => {});
      if (!socket.destroyed) {
        socket.destroy();
      }
    };

    const finishError = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    socket.setTimeout(timeoutMs);

    socket.once('timeout', () => {
      finishError(new Error('TLS_TIMEOUT'));
    });

    socket.once('error', (err) => {
      finishError(err);
    });

    socket.once('close', () => {
      finishError(new Error('TLS socket closed before handshake completed'));
    });

    socket.once('secureConnect', () => {
      if (settled) return;
      settled = true;
      try {
        const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));
        const protocol = socket.getProtocol() || 'Unknown';
        const rawEphemeral = socket.getEphemeralKeyInfo();

        const rawCipher = socket.getCipher();
        const cipher: CipherInfo = {
          name: rawCipher?.name || 'Unknown',
          standardName: rawCipher?.standardName || rawCipher?.name || 'Unknown',
          version: rawCipher?.version || protocol,
        };

        const keyExchange = buildKeyExchangeInfo(rawEphemeral, protocol, cipher.standardName);

        const rawAlpn = socket.alpnProtocol;
        const alpn =
          typeof rawAlpn === 'string' && rawAlpn.length > 0 && rawAlpn !== 'false'
            ? rawAlpn
            : null;

        const authorized = Boolean(socket.authorized);
        const authorizationError = socket.authorizationError
          ? String(socket.authorizationError)
          : null;

        const peerCert = socket.getPeerCertificate(true);
        const chain = peerCert && Object.keys(peerCert).length > 0 ? extractCertChain(peerCert) : [];

        cleanup();
        resolve({
          protocol,
          keyExchange,
          cipher,
          alpn,
          authorized,
          authorizationError,
          latencyMs,
          chain,
        });
      } catch (err) {
        cleanup();
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  });
}

function shouldAttemptClassicalFallback(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  const code = (err as NodeJS.ErrnoException | undefined)?.code;

  if (
    code === 'ECONNREFUSED' ||
    code === 'EHOSTUNREACH' ||
    code === 'ENETUNREACH' ||
    code === 'EACCES'
  ) {
    return false;
  }

  return (
    msg === 'TLS_TIMEOUT' ||
    code === 'ETIMEDOUT' ||
    code === 'ECONNRESET' ||
    code === 'EPIPE' ||
    (typeof code === 'string' && (code.startsWith('ERR_SSL_') || code.startsWith('ERR_TLS_'))) ||
    /handshake|alert|socket disconnected|tls|closed before handshake/i.test(msg)
  );
}

async function resolveDomainAddresses(
  domain: string,
  timeoutMs: number
): Promise<Array<{ address: string; family: number }>> {
  const resolver = new dns.Resolver();
  if (resolver.getServers().length === 0) {
    return withTimeout(dns.lookup(domain, { all: true, verbatim: false }), timeoutMs, 'DNS');
  }

  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const queryPromise = Promise.allSettled([
    resolver.resolve4(domain),
    resolver.resolve6(domain),
  ]);

  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      try {
        resolver.cancel();
      } catch {
        // Ignore cancellation errors if already settled
      }
      reject(new Error('DNS_TIMEOUT'));
    }, timeoutMs);
  });

  // Prevent unhandled rejection if timeout settles first
  queryPromise.catch(() => {});

  let settled: [PromiseSettledResult<string[]>, PromiseSettledResult<string[]>];
  try {
    settled = await Promise.race([queryPromise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }

  if (timedOut) {
    throw new Error('DNS_TIMEOUT');
  }

  const [v4Res, v6Res] = settled;
  const records: Array<{ address: string; family: number }> = [];

  if (v4Res.status === 'fulfilled') {
    for (const address of v4Res.value) {
      records.push({ address, family: 4 });
    }
  }
  if (v6Res.status === 'fulfilled') {
    for (const address of v6Res.value) {
      records.push({ address, family: 6 });
    }
  }

  if (records.length > 0) {
    return records;
  }

  const firstErr =
    v4Res.status === 'rejected'
      ? v4Res.reason
      : v6Res.status === 'rejected'
        ? v6Res.reason
        : new Error('ENODATA');
  throw firstErr instanceof Error ? firstErr : new Error(String(firstErr));
}

export interface ProbeOptions {
  forceRefresh?: boolean;
  dnsTimeoutMs?: number;
  tlsTimeoutMs?: number;
  maxBudgetMs?: number;
}

function resolvePositiveMs(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : fallback;
}

async function executeLiveProbe(
  domain: string,
  displayDomain: string,
  options?: ProbeOptions
): Promise<ProbeResponse> {
  const probeStartedAt = Date.now();
  const dnsTimeoutMs = resolvePositiveMs(options?.dnsTimeoutMs, DNS_TIMEOUT_MS);
  const tlsTimeoutMs = resolvePositiveMs(options?.tlsTimeoutMs, TLS_TIMEOUT_MS);
  const maxBudgetMs = resolvePositiveMs(options?.maxBudgetMs, MAX_LIVE_PROBE_BUDGET_MS);

  // Step 1: DNS resolution BEFORE connecting (cancellable c-ares resolver + strict SSRF protection)
  let addresses: Array<{ address: string; family: number }>;
  try {
    addresses = await resolveDomainAddresses(domain, dnsTimeoutMs);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const code = (err as NodeJS.ErrnoException | undefined)?.code;
    if (msg === 'DNS_TIMEOUT' || code === 'ETIMEOUT') {
      return {
        ok: false,
        code: 'TIMEOUT',
        domain,
        error: `域名 ${displayDomain} DNS 解析超时，请稍后重试`,
      };
    }
    return {
      ok: false,
      code: 'DNS_ERROR',
      domain,
      error: `无法解析域名 ${displayDomain} 的 DNS 记录（请确认域名已配置公网 A/AAAA 记录）`,
    };
  }

  // Step 2: Validate EVERY resolved IP to prevent private network / cloud metadata / rebinding SSRF
  const safeTargets = selectSafeIps(addresses);
  if (!safeTargets.ok) {
    return {
      ok: false,
      code: 'SSRF_BLOCKED',
      domain,
      error: safeTargets.error,
    };
  }

  // Step 3: Live TLS handshake directly against up to 2 validated IPs with SNI = domain,
  // automatically falling back to classical-only ClientHello if target is PQC-intolerant.
  const candidates = safeTargets.targets.slice(0, MAX_PROBE_TARGETS);
  const deadline = probeStartedAt + maxBudgetMs;
  let tlsInfo: TlsHandshakeResult | null = null;
  let resolvedIp = candidates[0].ip;
  let pqcIntolerant = false;
  let lastError: unknown = null;

  for (let i = 0; i < candidates.length; i += 1) {
    const target = candidates[i];
    const remainingBeforePrimary = deadline - Date.now();
    if (remainingBeforePrimary <= 0) {
      lastError = lastError ?? new Error('TLS_TIMEOUT');
      break;
    }
    if (i > 0 && remainingBeforePrimary < 500) {
      break;
    }

    const primaryTimeout =
      i === 0
        ? Math.min(tlsTimeoutMs, remainingBeforePrimary)
        : Math.min(SECONDARY_IP_TIMEOUT_MS, tlsTimeoutMs, remainingBeforePrimary);

    try {
      tlsInfo = await performTlsHandshake(target.ip, domain, {
        ecdhCurve: TLS_GROUPS,
        timeoutMs: primaryTimeout,
      });
      resolvedIp = target.ip;
      pqcIntolerant = false;
      break;
    } catch (primaryErr) {
      lastError = primaryErr;

      if (shouldAttemptClassicalFallback(primaryErr)) {
        const remainingForFallback = deadline - Date.now();
        if (remainingForFallback >= 500) {
          try {
            tlsInfo = await performTlsHandshake(target.ip, domain, {
              ecdhCurve: CLASSICAL_TLS_GROUPS,
              timeoutMs: Math.min(CLASSICAL_FALLBACK_TIMEOUT_MS, tlsTimeoutMs, remainingForFallback),
            });
            resolvedIp = target.ip;
            pqcIntolerant = true;
            break;
          } catch {
            // Fall through to try next validated IP if available
          }
        }
      }
    }
  }

  if (!tlsInfo) {
    const msg = lastError instanceof Error ? lastError.message : String(lastError);
    const code = (lastError as NodeJS.ErrnoException | undefined)?.code;

    if (msg === 'TLS_TIMEOUT' || code === 'ETIMEDOUT') {
      const timeoutSec = Math.max(1, Math.round(tlsTimeoutMs / 1000));
      return {
        ok: false,
        code: 'TIMEOUT',
        domain,
        error: `连接 ${displayDomain}:443 超时（${timeoutSec} 秒内未完成 TLS 握手，目标可能未开放 HTTPS 或防火墙拦截）`,
      };
    }

    if (code === 'ECONNREFUSED') {
      return {
        ok: false,
        code: 'TLS_ERROR',
        domain,
        error: `${displayDomain} 拒绝了 443 端口连接（未启用 HTTPS 服务）`,
      };
    }

    if (code === 'ECONNRESET') {
      return {
        ok: false,
        code: 'TLS_ERROR',
        domain,
        error: `${displayDomain} 在 TLS 握手中途重置了连接`,
      };
    }

    return {
      ok: false,
      code: 'TLS_ERROR',
      domain,
      error: `TLS 握手失败：${msg}`,
    };
  }

  const observedAt = Date.now();
  const verdict = evaluateVerdict({
    domain: displayDomain,
    protocol: tlsInfo.protocol,
    keyExchange: tlsInfo.keyExchange,
    cipher: tlsInfo.cipher,
    alpn: tlsInfo.alpn,
    authorized: tlsInfo.authorized,
    authorizationError: tlsInfo.authorizationError,
    chain: tlsInfo.chain,
    ...(pqcIntolerant ? { pqcIntolerant: true } : {}),
  }, observedAt);

  const result: ProbeResult = {
    ok: true,
    domain,
    displayDomain,
    resolvedIp,
    protocol: tlsInfo.protocol,
    keyExchange: tlsInfo.keyExchange,
    cipher: tlsInfo.cipher,
    alpn: tlsInfo.alpn,
    authorized: tlsInfo.authorized,
    authorizationError: tlsInfo.authorizationError,
    latencyMs: tlsInfo.latencyMs,
    chain: tlsInfo.chain,
    inferredEdge: inferEdgeVendor(tlsInfo.chain, domain),
    verdict,
    checkedAt: new Date(observedAt).toISOString(),
    cached: false,
    ...(pqcIntolerant ? { pqcIntolerant: true } : {}),
  };

  setCachedResult(domain, result);
  return result;
}

export async function probeDomain(
  rawDomain: string,
  options?: ProbeOptions
): Promise<ProbeResponse> {
  if (typeof rawDomain !== 'string' || rawDomain.length > MAX_RAW_DOMAIN_LENGTH) {
    return {
      ok: false,
      code: 'INVALID_DOMAIN',
      error: '域名格式无效或长度超限',
    };
  }

  const normalized = normalizeDomain(rawDomain);
  if (!normalized.ok) {
    return {
      ok: false,
      code: 'INVALID_DOMAIN',
      error: normalized.error,
    };
  }

  const { domain, displayDomain } = normalized;

  const cached = getCachedResult(domain, { forceRefresh: options?.forceRefresh });
  if (cached) {
    return { ...cached, displayDomain };
  }

  // Coalesce concurrent requests for the same domain into a single outbound TLS probe.
  const existingFlight = inFlightProbes.get(domain);
  if (existingFlight) {
    const shared = await existingFlight;
    return shared.ok ? { ...shared, displayDomain } : shared;
  }

  if (activeLiveProbes >= MAX_CONCURRENT_PROBES) {
    return {
      ok: false,
      code: 'RATE_LIMITED',
      domain,
      retryAfterSec: 3,
      error: '当前探测队列繁忙，请几秒后重试',
    };
  }

  activeLiveProbes += 1;
  const flight = executeLiveProbe(domain, displayDomain, options).finally(() => {
    activeLiveProbes = Math.max(0, activeLiveProbes - 1);
    if (inFlightProbes.get(domain) === flight) {
      inFlightProbes.delete(domain);
    }
  });
  inFlightProbes.set(domain, flight);
  return flight;
}

export function clearProbeCache(): void {
  probeCache.clear();
  inFlightProbes.clear();
}

export function mapErrorStatus(response: ProbeError): number {
  switch (response.code) {
    case 'INVALID_DOMAIN':
      return 400;
    case 'SSRF_BLOCKED':
    case 'FORBIDDEN':
      return 403;
    case 'METHOD_NOT_ALLOWED':
      return 405;
    case 'RATE_LIMITED':
      return 429;
    case 'TIMEOUT':
      return 504;
    case 'DNS_ERROR':
    case 'TLS_ERROR':
      return 502;
    default:
      return 500;
  }
}
