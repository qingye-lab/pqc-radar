import type { IncomingMessage, ServerResponse } from 'node:http';

const CLIENT_HEADER_NAME = 'x-pqc-client';
const EXPECTED_CLIENT_VALUE = 'web';

function normalizeOrigin(raw: string): string | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.origin.toLowerCase();
  } catch {
    return null;
  }
}

export type TrustProxyMode = 'vercel' | 'cloudflare' | 'proxy' | 'none';

export function resolveTrustProxy(env: NodeJS.ProcessEnv = process.env): TrustProxyMode {
  const raw = env.PQC_TRUST_PROXY?.trim().toLowerCase();
  if (raw) {
    if (raw === 'vercel') return 'vercel';
    if (raw === 'cloudflare') return 'cloudflare';
    if (raw === 'proxy' || raw === '1' || raw === 'true') return 'proxy';
    if (raw === 'none' || raw === '0' || raw === 'false') return 'none';
  }
  if (env.VERCEL === '1' || Boolean(env.VERCEL_URL)) {
    return 'vercel';
  }
  return 'none';
}

function isLocalHost(hostHeader: string): boolean {
  const trimmed = hostHeader.trim();
  if (!trimmed) return false;
  try {
    const hostname = new URL(`http://${trimmed}`).hostname.toLowerCase();
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]' || hostname === '::1';
  } catch {
    return false;
  }
}

export function getAllowedOrigins(
  req: IncomingMessage,
  env: NodeJS.ProcessEnv = process.env
): Set<string> {
  const allowed = new Set<string>();
  const trustProxy = resolveTrustProxy(env) !== 'none';
  const rawHost = trustProxy
    ? (req.headers['x-forwarded-host'] || req.headers.host || '')
    : (req.headers.host || '');
  const host = rawHost.toString().split(',')[0]?.trim();
  if (host) {
    const forwardedProto = trustProxy
      ? (req.headers['x-forwarded-proto'] || '').toString().split(',')[0]?.trim().toLowerCase()
      : '';
    const primaryProto = forwardedProto === 'http' || forwardedProto === 'https'
      ? forwardedProto
      : isLocalHost(host)
        ? 'http'
        : 'https';
    const primary = normalizeOrigin(`${primaryProto}://${host}`);
    if (primary) allowed.add(primary);
    const httpsVariant = normalizeOrigin(`https://${host}`);
    if (httpsVariant) allowed.add(httpsVariant);
    if (isLocalHost(host)) {
      const httpVariant = normalizeOrigin(`http://${host}`);
      if (httpVariant) allowed.add(httpVariant);
    }
  }

  for (const candidate of [
    env.VITE_SITE_URL,
    env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}` : undefined,
    env.VERCEL_URL ? `https://${env.VERCEL_URL}` : undefined,
  ]) {
    if (!candidate) continue;
    const origin = normalizeOrigin(candidate);
    if (origin) allowed.add(origin);
  }

  if (env.PQC_ALLOWED_ORIGINS) {
    for (const part of env.PQC_ALLOWED_ORIGINS.split(',')) {
      const origin = normalizeOrigin(part.trim());
      if (origin) allowed.add(origin);
    }
  }

  return allowed;
}

export interface GuardResult {
  readonly ok: boolean;
  readonly allowedOrigin: string | null;
  readonly reason?: string;
}

export function evaluateRequestGuard(
  req: IncomingMessage,
  options?: { requireWriteClient?: boolean; env?: NodeJS.ProcessEnv }
): GuardResult {
  const env = options?.env ?? process.env;
  const allowedOrigins = getAllowedOrigins(req, env);

  const rawOrigin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  const origin = rawOrigin ? normalizeOrigin(rawOrigin) : null;
  const secFetchSite = typeof req.headers['sec-fetch-site'] === 'string'
    ? req.headers['sec-fetch-site'].trim().toLowerCase()
    : '';

  if (env.PQC_DISABLE_ORIGIN_GUARD === '1') {
    return { ok: true, allowedOrigin: origin && allowedOrigins.has(origin) ? origin : null };
  }

  // Always block cross-site browser requests from foreign origins.
  if (rawOrigin) {
    if (!origin || !allowedOrigins.has(origin)) {
      return { ok: false, allowedOrigin: null, reason: '不允许跨站调用探测接口' };
    }
  }

  if (secFetchSite === 'cross-site') {
    return { ok: false, allowedOrigin: null, reason: '不允许跨站调用探测接口' };
  }

  // Also check Referer if present without Origin.
  if (!rawOrigin && typeof req.headers.referer === 'string' && req.headers.referer.trim()) {
    const refOrigin = normalizeOrigin(req.headers.referer.trim());
    if (refOrigin && !allowedOrigins.has(refOrigin) && options?.requireWriteClient) {
      return { ok: false, allowedOrigin: null, reason: '请从本站页面提交检测记录' };
    }
  }

  // POST /api/check writes to the shared leaderboard: require browser-side client header
  // plus a verified same-origin signal so bare scripts/curl cannot stuff the leaderboard.
  if (options?.requireWriteClient) {
    const clientHeader = typeof req.headers[CLIENT_HEADER_NAME] === 'string'
      ? req.headers[CLIENT_HEADER_NAME].trim().toLowerCase()
      : '';
    const hasSameOriginSignal =
      Boolean(origin && allowedOrigins.has(origin)) ||
      secFetchSite === 'same-origin' ||
      secFetchSite === 'same-site';

    if (clientHeader !== EXPECTED_CLIENT_VALUE || !hasSameOriginSignal) {
      return {
        ok: false,
        allowedOrigin: origin && allowedOrigins.has(origin) ? origin : null,
        reason: '请通过本站页面提交检测请求',
      };
    }
  }

  return {
    ok: true,
    allowedOrigin: origin && allowedOrigins.has(origin) ? origin : null,
  };
}

export function applyCorsAndSecurityHeaders(
  res: ServerResponse,
  allowedOrigin: string | null,
  methods: string
): void {
  res.setHeader('Vary', 'Origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (allowedOrigin) {
    res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
    res.setHeader('Access-Control-Allow-Methods', methods);
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-PQC-Client');
  }
}
