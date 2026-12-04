import { execFileSync } from 'node:child_process';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import type { DetailedPeerCertificate } from 'node:tls';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  buildKeyExchangeInfo,
  CLASSICAL_TLS_GROUPS,
  clearProbeCache,
  extractCertChain,
  mapErrorStatus,
  peekCachedProbe,
  performTlsHandshake,
  probeDomain,
  TLS_GROUPS,
} from '../src/server/probe';
import type { ProbeError } from '../src/shared/types';

/**
 * Parses the TLS 1.3 key_share (0x0033) extension from a raw TLS ClientHello record
 * and returns the list of offered NamedGroup IDs (e.g. 0x11ec for X25519MLKEM768, 0x001d for X25519).
 */
function extractClientHelloKeyShareGroups(record: Buffer): number[] {
  if (record.length < 9 || record[0] !== 0x16 || record[5] !== 0x01) {
    throw new Error('Not a TLS ClientHello handshake record');
  }
  // Record header (5) + Handshake header (4) + legacy_version (2) + random (32)
  let off = 5 + 4 + 2 + 32;
  const sessionIdLen = record[off];
  off += 1 + sessionIdLen;
  const cipherSuitesLen = record.readUInt16BE(off);
  off += 2 + cipherSuitesLen;
  const compMethodsLen = record[off];
  off += 1 + compMethodsLen;
  const extensionsLen = record.readUInt16BE(off);
  off += 2;
  const extensionsEnd = off + extensionsLen;

  const groups: number[] = [];
  while (off + 4 <= extensionsEnd) {
    const extType = record.readUInt16BE(off);
    const extLen = record.readUInt16BE(off + 2);
    off += 4;
    if (extType === 0x0033) {
      const ksLen = record.readUInt16BE(off);
      let kOff = off + 2;
      const ksEnd = kOff + ksLen;
      while (kOff + 4 <= ksEnd) {
        const groupId = record.readUInt16BE(kOff);
        const keyLen = record.readUInt16BE(kOff + 2);
        groups.push(groupId);
        kOff += 4 + keyLen;
      }
    }
    off += extLen;
  }
  return groups;
}

function captureClientHello(ecdhCurve: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const server = net.createServer((sock) => {
      const chunks: Buffer[] = [];
      let done = false;

      sock.on('data', (chunk) => {
        chunks.push(chunk);
        const combined = Buffer.concat(chunks);
        if (combined.length >= 5) {
          const recordLen = combined.readUInt16BE(3);
          if (combined.length >= 5 + recordLen && !done) {
            done = true;
            sock.destroy();
            server.close();
            resolve(combined.subarray(0, 5 + recordLen));
          }
        }
      });

      sock.on('error', () => {});
    });

    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close();
        reject(new Error('Failed to bind capture server'));
        return;
      }
      performTlsHandshake('127.0.0.1', 'example.com', {
        port: address.port,
        ecdhCurve,
        timeoutMs: 2000,
      }).catch(() => {
        // Expected rejection because capture server intentionally closes socket after reading ClientHello
      });
    });
  });
}

describe('ClientHello key_share groups (HRR mitigation)', () => {
  it('sends both X25519MLKEM768 (0x11ec) and X25519 (0x1d) key_share entries with TLS_GROUPS', async () => {
    const record = await captureClientHello(TLS_GROUPS);
    const groups = extractClientHelloKeyShareGroups(record);
    expect(groups).toContain(0x11ec);
    expect(groups).toContain(0x001d);
  });

  it('sends only classical X25519 (0x1d) key_share without PQC group when using CLASSICAL_TLS_GROUPS', async () => {
    const record = await captureClientHello(CLASSICAL_TLS_GROUPS);
    const groups = extractClientHelloKeyShareGroups(record);
    expect(groups).toContain(0x001d);
    expect(groups).not.toContain(0x11ec);
  });
});

describe('buildKeyExchangeInfo & extractCertChain unit tests', () => {
  it('recognizes static RSA and static ECDH ciphers on TLS 1.2 when ephemeral key info is empty', () => {
    const rsa = buildKeyExchangeInfo({}, 'TLSv1.2', 'TLS_RSA_WITH_AES_128_GCM_SHA256');
    expect(rsa).toMatchObject({
      name: 'RSA (Static)',
      type: 'RSA',
      size: null,
      isPostQuantum: false,
      isHybrid: false,
    });

    const staticEcdh = buildKeyExchangeInfo({}, 'TLSv1.2', 'TLS_ECDH_ECDSA_WITH_AES_128_GCM_SHA256');
    expect(staticEcdh).toEqual({
      name: 'ECDH (Static)',
      type: 'ECDH',
      size: null,
      isPostQuantum: false,
      isHybrid: false,
      summary: '静态 ECDH 密钥交换（无前向保密）',
    });

    const unknownTls13 = buildKeyExchangeInfo({}, 'TLSv1.3', 'TLS_AES_256_GCM_SHA384');
    expect(unknownTls13.name).toBe('Unknown');
  });

  it('identifies hybrid post-quantum group only under TLS 1.3', () => {
    const pq13 = buildKeyExchangeInfo(
      { type: 'TLSGroup', name: 'X25519MLKEM768' } as unknown as tls.EphemeralKeyInfo,
      'TLSv1.3',
      'TLS_AES_256_GCM_SHA384'
    );
    expect(pq13.isPostQuantum).toBe(true);
    expect(pq13.isHybrid).toBe(true);

    const pq12 = buildKeyExchangeInfo(
      { type: 'TLSGroup', name: 'X25519MLKEM768' } as unknown as tls.EphemeralKeyInfo,
      'TLSv1.2',
      'TLS_ECDHE_RSA_WITH_AES_128_GCM_SHA256'
    );
    expect(pq12.isPostQuantum).toBe(false);
    expect(pq12.isHybrid).toBe(false);
  });

  it('handles missing or invalid valid_from / valid_to in extractCertChain without faking current time', () => {
    const mockLeaf = {
      subject: { CN: 'missing-dates.example' },
      issuer: { CN: 'Mock CA' },
      valid_from: '',
      valid_to: '',
      fingerprint256: 'AA:BB:CC:DD',
      serialNumber: '01',
    } as unknown as DetailedPeerCertificate;

    const chain = extractCertChain(mockLeaf);
    expect(chain).toHaveLength(1);
    expect(chain[0].validFrom).toBe('');
    expect(chain[0].validTo).toBe('');
    expect(chain[0].daysRemaining).toBe(0);

    const invalidDatesLeaf = {
      ...mockLeaf,
      valid_from: 'not-a-real-date',
      valid_to: 'also-invalid',
    } as unknown as DetailedPeerCertificate;
    const chain2 = extractCertChain(invalidDatesLeaf);
    expect(chain2[0].validFrom).toBe('');
    expect(chain2[0].validTo).toBe('');
    expect(chain2[0].daysRemaining).toBe(0);
  });
});

describe('local TLS server handshake, teardown safety, and probeDomain flow', () => {
  let tmpDir: string;
  let keyPem: Buffer;
  let certPem: Buffer;
  let tlsServer: tls.Server;
  let tlsPort: number;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pqc-radar-probe-test-'));
    const keyPath = path.join(tmpDir, 'key.pem');
    const certPath = path.join(tmpDir, 'cert.pem');
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'ec',
        '-pkeyopt',
        'ec_paramgen_curve:secp384r1',
        '-keyout',
        keyPath,
        '-out',
        certPath,
        '-days',
        '30',
        '-nodes',
        '-subj',
        '/CN=localhost.test',
        '-addext',
        'subjectAltName=DNS:localhost.test',
      ],
      { stdio: 'pipe' }
    );
    keyPem = fs.readFileSync(keyPath);
    certPem = fs.readFileSync(certPath);

    tlsServer = tls.createServer({
      key: keyPem,
      cert: certPem,
      ecdhCurve: 'X25519MLKEM768:X25519:prime256v1',
      ALPNProtocols: ['h2', 'http/1.1'],
    });
    tlsServer.on('tlsClientError', () => {});

    await new Promise<void>((resolve) => {
      tlsServer.listen(0, '127.0.0.1', () => {
        const addr = tlsServer.address();
        if (addr && typeof addr !== 'string') {
          tlsPort = addr.port;
        }
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => {
      tlsServer.close(() => resolve());
    });
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  afterEach(() => {
    clearProbeCache();
    vi.restoreAllMocks();
  });

  it('completes a real local TLS 1.3 handshake and extracts ECDSA P-384 cert metadata', async () => {
    const res = await performTlsHandshake('127.0.0.1', 'localhost.test', {
      port: tlsPort,
      timeoutMs: 3000,
    });

    expect(res.protocol).toBe('TLSv1.3');
    expect(res.keyExchange.name).toBe('X25519MLKEM768');
    expect(res.keyExchange.isPostQuantum).toBe(true);
    expect(res.keyExchange.isHybrid).toBe(true);
    expect(res.alpn).toBe('h2');
    expect(res.authorized).toBe(false);
    expect(res.authorizationError).toContain('SELF_SIGNED');
    expect(res.chain).toHaveLength(1);
    expect(res.chain[0]).toMatchObject({
      role: 'leaf',
      subjectCN: 'localhost.test',
      publicKeyType: 'ECDSA',
      publicKeyDetail: 'ECDSA P-384',
      keyBits: 384,
    });
    expect(res.chain[0].sanList).toContain('localhost.test');
    expect(res.chain[0].daysRemaining).toBeGreaterThanOrEqual(28);
  });

  it('tears down sockets cleanly on timeout and abrupt reset without emitting uncaught errors', async () => {
    const uncaught: Error[] = [];
    const onUncaught = (err: Error) => uncaught.push(err);
    process.on('uncaughtException', onUncaught);

    const blackhole = net.createServer((sock) => {
      // Accept TCP connection and never respond so client hits TLS_TIMEOUT
      sock.on('error', () => {});
    });
    const resetter = net.createServer((sock) => {
      sock.once('data', () => {
        sock.resetAndDestroy();
      });
      sock.on('error', () => {});
    });

    try {
      const blackholePort = await new Promise<number>((resolve) => {
        blackhole.listen(0, '127.0.0.1', () => {
          const addr = blackhole.address() as net.AddressInfo;
          resolve(addr.port);
        });
      });
      const resetterPort = await new Promise<number>((resolve) => {
        resetter.listen(0, '127.0.0.1', () => {
          const addr = resetter.address() as net.AddressInfo;
          resolve(addr.port);
        });
      });

      await expect(
        performTlsHandshake('127.0.0.1', 'timeout.test', {
          port: blackholePort,
          timeoutMs: 120,
        })
      ).rejects.toThrow('TLS_TIMEOUT');

      await expect(
        performTlsHandshake('127.0.0.1', 'reset.test', {
          port: resetterPort,
          timeoutMs: 1000,
        })
      ).rejects.toThrow();

      // Allow a tick for any delayed socket error events
      await new Promise((r) => setTimeout(r, 50));
      expect(uncaught).toHaveLength(0);
    } finally {
      process.off('uncaughtException', onUncaught);
      blackhole.close();
      resetter.close();
    }
  });

  it('caches probeDomain results, supports peekCachedProbe and clearProbeCache, and blocks SSRF IPs', async () => {
    const realTlsConnect = tls.connect.bind(tls);
    vi.spyOn(dns.Resolver.prototype, 'getServers').mockReturnValue(['1.1.1.1']);
    vi.spyOn(dns.Resolver.prototype, 'resolve4').mockImplementation(async (host) => {
      if (host === 'ssrf-mixed.example') {
        return ['93.184.216.34', '169.254.169.254'];
      }
      return ['93.184.216.34'];
    });
    vi.spyOn(dns.Resolver.prototype, 'resolve6').mockRejectedValue(
      Object.assign(new Error('queryAaaa ENODATA'), { code: 'ENODATA' })
    );

    const connectSpy = vi.spyOn(tls, 'connect').mockImplementation(((opts: tls.ConnectionOptions) => {
      if (opts.host === '93.184.216.34') {
        return realTlsConnect({ ...opts, host: '127.0.0.1', port: tlsPort });
      }
      return realTlsConnect(opts);
    }) as typeof tls.connect);

    expect(peekCachedProbe('localhost.test')).toBe(false);

    const first = await probeDomain('localhost.test');
    expect(first.ok).toBe(true);
    if (first.ok) {
      expect(first.cached).toBe(false);
      expect(first.resolvedIp).toBe('93.184.216.34');
      expect(first.pqcIntolerant).toBeUndefined();
      expect(first.protocol).toBe('TLSv1.3');
    }
    expect(connectSpy).toHaveBeenCalledTimes(1);
    expect(peekCachedProbe('localhost.test')).toBe(true);

    const second = await probeDomain('localhost.test');
    expect(second.ok).toBe(true);
    if (second.ok) {
      expect(second.cached).toBe(true);
    }
    // Cached hit should not trigger another TLS connection
    expect(connectSpy).toHaveBeenCalledTimes(1);

    clearProbeCache();
    expect(peekCachedProbe('localhost.test')).toBe(false);

    const ssrf = await probeDomain('ssrf-mixed.example');
    expect(ssrf.ok).toBe(false);
    if (!ssrf.ok) {
      expect(ssrf.code).toBe('SSRF_BLOCKED');
    }
    expect(connectSpy).toHaveBeenCalledTimes(1);
  });

  it('falls back to classical ClientHello and marks pqcIntolerant when PQC handshake resets', async () => {
    const realTlsConnect = tls.connect.bind(tls);
    // Start a server that drops the first PQC connection (reset) and accepts classical TLS connections
    const intolerantServer = net.createServer((sock) => {
      sock.once('data', (chunk) => {
        // PQC ClientHello with ML-KEM768 key_share is >1200 bytes; classical is much smaller
        if (chunk.length > 900) {
          sock.resetAndDestroy();
          return;
        }
        // Proxy classical ClientHello bytes directly to our real local TLS server
        const upstream = net.connect(tlsPort, '127.0.0.1', () => {
          upstream.write(chunk);
          sock.pipe(upstream);
          upstream.pipe(sock);
        });
        upstream.on('error', () => sock.destroy());
        sock.on('error', () => upstream.destroy());
      });
      sock.on('error', () => {});
    });

    const intolerantPort = await new Promise<number>((resolve) => {
      intolerantServer.listen(0, '127.0.0.1', () => {
        resolve((intolerantServer.address() as net.AddressInfo).port);
      });
    });

    try {
      vi.spyOn(dns.Resolver.prototype, 'getServers').mockReturnValue(['1.1.1.1']);
      vi.spyOn(dns.Resolver.prototype, 'resolve4').mockResolvedValue(['93.184.216.34']);
      vi.spyOn(dns.Resolver.prototype, 'resolve6').mockRejectedValue(
        Object.assign(new Error('queryAaaa ENODATA'), { code: 'ENODATA' })
      );
      vi.spyOn(tls, 'connect').mockImplementation(((opts: tls.ConnectionOptions) => {
        if (opts.host === '93.184.216.34') {
          return realTlsConnect({ ...opts, host: '127.0.0.1', port: intolerantPort });
        }
        return realTlsConnect(opts);
      }) as typeof tls.connect);

      const result = await probeDomain('intolerant.example');
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.pqcIntolerant).toBe(true);
        expect(result.keyExchange.name).toBe('X25519');
        const kx = result.verdict.scoreBreakdown.find((i) => i.id === 'key_exchange');
        expect(kx?.reason).toContain('后量子 ClientHello');
      }
    } finally {
      intolerantServer.close();
    }
  });

  it('does not attempt classical fallback on ECONNREFUSED and retries the second validated IP', async () => {
    const realTlsConnect = tls.connect.bind(tls);
    // Allocate a closed local port to produce deterministic ECONNREFUSED
    const closedPort = await new Promise<number>((resolve) => {
      const s = net.createServer();
      s.listen(0, '127.0.0.1', () => {
        const port = (s.address() as net.AddressInfo).port;
        s.close(() => resolve(port));
      });
    });

    vi.spyOn(dns.Resolver.prototype, 'getServers').mockReturnValue(['1.1.1.1']);
    vi.spyOn(dns.Resolver.prototype, 'resolve4').mockImplementation(async (host) => {
      if (host === 'single-refused.example') {
        return ['93.184.216.34'];
      }
      return ['93.184.216.34', '93.184.216.35'];
    });
    vi.spyOn(dns.Resolver.prototype, 'resolve6').mockRejectedValue(
      Object.assign(new Error('queryAaaa ENODATA'), { code: 'ENODATA' })
    );

    const connectSpy = vi.spyOn(tls, 'connect').mockImplementation(((opts: tls.ConnectionOptions) => {
      if (opts.host === '93.184.216.34') {
        return realTlsConnect({ ...opts, host: '127.0.0.1', port: closedPort });
      }
      if (opts.host === '93.184.216.35') {
        return realTlsConnect({ ...opts, host: '127.0.0.1', port: tlsPort });
      }
      return realTlsConnect(opts);
    }) as typeof tls.connect);

    // Single IP returning ECONNREFUSED should NOT retry classical fallback
    const refused = await probeDomain('single-refused.example');
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      expect(refused.code).toBe('TLS_ERROR');
      expect(refused.error).toContain('拒绝了 443 端口连接');
    }
    expect(connectSpy).toHaveBeenCalledTimes(1);

    // Two IPs where 1st refuses and 2nd succeeds should retry 2nd IP cleanly
    connectSpy.mockClear();
    const failover = await probeDomain('failover.example');
    expect(failover.ok).toBe(true);
    if (failover.ok) {
      expect(failover.resolvedIp).toBe('93.184.216.35');
      expect(failover.pqcIntolerant).toBeUndefined();
    }
    expect(connectSpy).toHaveBeenCalledTimes(2);
  });
});

describe('probeDomain invalid input handling & mapErrorStatus', () => {
  afterEach(() => {
    clearProbeCache();
  });

  it('rejects invalid domains, non-http(s) schemes, and oversized inputs without network calls', async () => {
    for (const input of ['', '127.0.0.1', 'ftp://example.com', 'a'.repeat(301) + '.com']) {
      const res = await probeDomain(input);
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.code).toBe('INVALID_DOMAIN');
      }
      expect(peekCachedProbe(input)).toBe(false);
    }
  });

  it('maps every ProbeError code to the expected HTTP status code', () => {
    const cases: Array<[ProbeError['code'], number]> = [
      ['INVALID_DOMAIN', 400],
      ['SSRF_BLOCKED', 403],
      ['FORBIDDEN', 403],
      ['METHOD_NOT_ALLOWED', 405],
      ['RATE_LIMITED', 429],
      ['TIMEOUT', 504],
      ['DNS_ERROR', 502],
      ['TLS_ERROR', 502],
      ['INTERNAL_ERROR', 500],
    ];
    for (const [code, expectedStatus] of cases) {
      expect(mapErrorStatus({ ok: false, code, error: 'err' })).toBe(expectedStatus);
    }
  });
});
