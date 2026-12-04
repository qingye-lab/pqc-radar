import type { IncomingMessage, ServerResponse } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { evaluateRequestGuard, getAllowedOrigins, resolveTrustProxy } from '../src/server/guard';
import { serveLeaderboard, serveProbe } from '../src/server/http';
import { resetPopularCacheForTest } from '../src/server/popular';
import {
  consumeRateLimits,
  createMemoryRateLimiter,
  createRedisRateLimiterFromEnv,
  getClientIp,
} from '../src/server/rateLimit';
import type { ProbeResult } from '../src/shared/types';

function mockReq(options: {
  method?: string;
  url?: string;
  headers?: Record<string, string>;
  remoteAddress?: string;
}): IncomingMessage {
  return {
    method: options.method ?? 'GET',
    url: options.url ?? '/api/check?domain=cloudflare.com',
    headers: options.headers ?? { host: 'pqc.yanqing.li' },
    socket: { remoteAddress: options.remoteAddress ?? '203.0.113.10' },
  } as unknown as IncomingMessage;
}

function mockRes() {
  const headers = new Map<string, string>();
  let body = '';
  const res = {
    statusCode: 200,
    setHeader(name: string, value: string | string[]) {
      headers.set(name.toLowerCase(), Array.isArray(value) ? value.join(', ') : String(value));
    },
    getHeader(name: string) {
      return headers.get(name.toLowerCase());
    },
    end(chunk?: string) {
      if (chunk) body += chunk;
    },
  } as unknown as ServerResponse;

  return {
    res,
    headers,
    getBody: () => body,
    getJson: <T = Record<string, unknown>>() => JSON.parse(body) as T,
  };
}

const SAMPLE_RESULT: ProbeResult = {
  ok: true,
  domain: 'cloudflare.com',
  displayDomain: 'cloudflare.com',
  resolvedIp: '104.16.132.229',
  protocol: 'TLSv1.3',
  keyExchange: {
    name: 'X25519MLKEM768',
    type: 'ECDH',
    size: 256,
    isPostQuantum: true,
    isHybrid: true,
    summary: '后量子混合密钥交换',
  },
  cipher: {
    name: 'TLS_AES_256_GCM_SHA384',
    standardName: 'TLS_AES_256_GCM_SHA384',
    version: 'TLSv1.3',
  },
  alpn: 'h2',
  authorized: true,
  authorizationError: null,
  latencyMs: 32,
  chain: [],
  inferredEdge: 'Cloudflare Edge / CA',
  verdict: {
    scoringVersion: '2026-04-a',
    grade: 'S',
    score: 97,
    rawScore: 97,
    archetype: 'pqc',
    badgeText: 'S',
    tagline: 'ok',
    hndlRisk: 'low',
    hndlLabel: '低',
    authIssueKind: 'ok',
    scoreBreakdown: [],
    highlights: [],
    recommendations: [],
    shareCaption: 'ok',
  },
  checkedAt: new Date().toISOString(),
  cached: false,
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetPopularCacheForTest();
});

describe('request guard (origin & anti-script protection)', () => {
  it('blocks foreign origins and cross-site Sec-Fetch-Site on GET and POST', () => {
    const foreignGet = evaluateRequestGuard(
      mockReq({
        method: 'GET',
        headers: { host: 'pqc.yanqing.li', origin: 'https://evil.example' },
      })
    );
    expect(foreignGet.ok).toBe(false);
    expect(foreignGet.allowedOrigin).toBeNull();

    const crossSiteGet = evaluateRequestGuard(
      mockReq({
        method: 'GET',
        headers: { host: 'pqc.yanqing.li', 'sec-fetch-site': 'cross-site' },
      })
    );
    expect(crossSiteGet.ok).toBe(false);
  });

  it('requires X-PQC-Client and same-origin signal for POST leaderboard writes', () => {
    const barePost = evaluateRequestGuard(
      mockReq({
        method: 'POST',
        headers: { host: 'pqc.yanqing.li' },
      }),
      { requireWriteClient: true }
    );
    expect(barePost.ok).toBe(false);

    const missingClientHeader = evaluateRequestGuard(
      mockReq({
        method: 'POST',
        headers: { host: 'pqc.yanqing.li', origin: 'https://pqc.yanqing.li' },
      }),
      { requireWriteClient: true }
    );
    expect(missingClientHeader.ok).toBe(false);

    const legitimatePost = evaluateRequestGuard(
      mockReq({
        method: 'POST',
        headers: {
          host: 'pqc.yanqing.li',
          origin: 'https://pqc.yanqing.li',
          'x-pqc-client': 'web',
        },
      }),
      { requireWriteClient: true }
    );
    expect(legitimatePost.ok).toBe(true);
    expect(legitimatePost.allowedOrigin).toBe('https://pqc.yanqing.li');
  });

  it('allows localhost and IPv6 [::1] http origins in local development', () => {
    const localPost = evaluateRequestGuard(
      mockReq({
        method: 'POST',
        headers: {
          host: 'localhost:5178',
          origin: 'http://localhost:5178',
          'x-pqc-client': 'web',
        },
      }),
      { requireWriteClient: true, env: {} }
    );
    expect(localPost.ok).toBe(true);
    expect(localPost.allowedOrigin).toBe('http://localhost:5178');

    const ipv6LocalPost = evaluateRequestGuard(
      mockReq({
        method: 'POST',
        headers: {
          host: '[::1]:5178',
          origin: 'http://[::1]:5178',
          'x-pqc-client': 'web',
        },
      }),
      { requireWriteClient: true, env: {} }
    );
    expect(ipv6LocalPost.ok).toBe(true);
    expect(ipv6LocalPost.allowedOrigin).toBe('http://[::1]:5178');
  });

  it('ignores spoofed x-forwarded-host and x-forwarded-proto outside trusted proxy mode', () => {
    const req = mockReq({
      method: 'POST',
      headers: {
        host: 'pqc.yanqing.li',
        'x-forwarded-host': 'evil.example',
        'x-forwarded-proto': 'http',
        origin: 'https://evil.example',
        'x-pqc-client': 'web',
      },
    });

    expect(resolveTrustProxy({})).toBe('none');
    expect(getAllowedOrigins(req, {})).not.toContain('https://evil.example');
    expect(getAllowedOrigins(req, { PQC_TRUST_PROXY: 'none' })).not.toContain('https://evil.example');
    expect(evaluateRequestGuard(req, { requireWriteClient: true, env: {} }).ok).toBe(false);

    expect(resolveTrustProxy({ VERCEL: '1' })).toBe('vercel');
    expect(getAllowedOrigins(req, { VERCEL: '1' }).has('https://evil.example')).toBe(true);
    expect(getAllowedOrigins(req, { PQC_TRUST_PROXY: 'proxy' }).has('http://evil.example')).toBe(true);
  });
});

describe('rate limiter', () => {
  it('enforces per-window limits and resets after window expiration', async () => {
    const limiter = createMemoryRateLimiter();
    const rule = { name: 'test_rule', limit: 2, windowMs: 1000 };

    const first = await limiter.consume('ip1', rule, 1000);
    const second = await limiter.consume('ip1', rule, 1100);
    const third = await limiter.consume('ip1', rule, 1200);
    const afterWindow = await limiter.consume('ip1', rule, 2100);

    expect(first.allowed).toBe(true);
    expect(first.remaining).toBe(1);
    expect(second.allowed).toBe(true);
    expect(second.remaining).toBe(0);
    expect(third.allowed).toBe(false);
    expect(third.retryAfterSec).toBeGreaterThanOrEqual(1);
    expect(afterWindow.allowed).toBe(true);
    expect(afterWindow.remaining).toBe(1);
  });

  it('extracts client IPs according to trusted proxy mode and blocks header spoofing when untrusted', () => {
    const spoofedReq = mockReq({
      remoteAddress: '198.51.100.42',
      headers: {
        'cf-connecting-ip': '203.0.113.5',
        'x-vercel-forwarded-for': '198.51.100.7, 10.0.0.1',
        'x-real-ip': '192.0.2.9',
        'x-forwarded-for': '198.51.100.1, 203.0.113.99',
      },
    });

    // Untrusted (default / PQC_TRUST_PROXY=none): ignore all spoofable forwarded headers
    expect(getClientIp(spoofedReq, {})).toBe('198.51.100.42');
    expect(getClientIp(spoofedReq, { PQC_TRUST_PROXY: 'none' })).toBe('198.51.100.42');

    // Vercel mode: prefer x-vercel-forwarded-for over x-real-ip, ignore cf-connecting-ip & x-forwarded-for
    expect(getClientIp(spoofedReq, { VERCEL: '1' })).toBe('198.51.100.7');
    expect(getClientIp(spoofedReq, { PQC_TRUST_PROXY: 'vercel' })).toBe('198.51.100.7');

    // Cloudflare mode: cf-connecting-ip takes precedence over x-vercel-forwarded-for
    expect(getClientIp(spoofedReq, { PQC_TRUST_PROXY: 'cloudflare' })).toBe('203.0.113.5');

    // Generic trusted proxy mode: rightmost IP of x-forwarded-for prevents leftmost spoofing
    const proxyReq = mockReq({
      remoteAddress: '10.0.0.2',
      headers: {
        'x-forwarded-for': '198.51.100.1, 203.0.113.99',
      },
    });
    expect(getClientIp(proxyReq, { PQC_TRUST_PROXY: 'proxy' })).toBe('203.0.113.99');
  });

  it('falls back to in-memory limiter if Upstash Redis fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')));
    const limiter = createRedisRateLimiterFromEnv({
      UPSTASH_REDIS_REST_URL: 'https://redis.example',
      UPSTASH_REDIS_REST_TOKEN: 'secret',
    });
    const rule = { name: 'fallback', limit: 1, windowMs: 5000 };

    expect((await limiter.consume('clientA', rule, 1000)).allowed).toBe(true);
    expect((await limiter.consume('clientA', rule, 1100)).allowed).toBe(false);
  });

  it('batches multiple checks into a single Upstash /pipeline HTTP request', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify([
          { result: [2, 45_000] },
          { result: [61, 300_000] },
        ]),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    const limiter = createRedisRateLimiterFromEnv({
      UPSTASH_REDIS_REST_URL: 'https://redis.example/',
      UPSTASH_REDIS_REST_TOKEN: 'secret-token',
    });

    const decisions = await consumeRateLimits(
      limiter,
      [
        { subject: 'ipHash', rule: { name: 'probe_post_1m', limit: 15, windowMs: 60_000 } },
        { subject: 'ipHash', rule: { name: 'probe_post_10m', limit: 60, windowMs: 600_000 } },
      ],
      1_000_000
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(calledUrl).toBe('https://redis.example/pipeline');
    const body = JSON.parse(String(calledInit.body)) as unknown[][];
    expect(body).toHaveLength(2);
    expect(body[0][0]).toBe('EVAL');
    expect(body[0][3]).toBe('pqc:rl:probe_post_1m:ipHash');
    expect(body[1][3]).toBe('pqc:rl:probe_post_10m:ipHash');

    expect(decisions).toHaveLength(2);
    expect(decisions[0]).toMatchObject({
      allowed: true,
      limit: 15,
      remaining: 13,
      retryAfterSec: 45,
      rule: 'probe_post_1m',
    });
    expect(decisions[1]).toMatchObject({
      allowed: false,
      limit: 60,
      remaining: 0,
      retryAfterSec: 300,
      rule: 'probe_post_10m',
    });
  });
});

describe('serveProbe & serveLeaderboard anti-abuse enforcement', () => {
  it('returns 403 for unverified POST scripts and never emits Access-Control-Allow-Origin: *', async () => {
    const out = mockRes();
    await serveProbe(
      mockReq({
        method: 'POST',
        url: '/api/check?domain=cloudflare.com',
        headers: { host: 'pqc.yanqing.li' },
      }),
      out.res,
      null,
      { limiter: createMemoryRateLimiter(), env: {}, probeFn: async () => SAMPLE_RESULT }
    );

    expect(out.res.statusCode).toBe(403);
    expect(out.getJson().code).toBe('FORBIDDEN');
    expect(out.headers.get('access-control-allow-origin')).toBeUndefined();
    expect(out.headers.get('vary')).toBe('Origin');
  });

  it('returns 400 cleanly for malformed request URLs instead of throwing', async () => {
    const out = mockRes();
    await serveProbe(
      mockReq({
        method: 'GET',
        url: 'http://[::1',
        headers: { host: 'pqc.yanqing.li' },
      }),
      out.res,
      null,
      { limiter: createMemoryRateLimiter(), env: {}, probeFn: async () => SAMPLE_RESULT }
    );

    expect(out.res.statusCode).toBe(400);
    expect(out.getJson().code).toBe('INVALID_DOMAIN');
  });

  it('does not burn probeLiveMinute, probeRefreshMinute, or probeRefreshDomain on invalid domains', async () => {
    const limiter = createMemoryRateLimiter();
    const env = {
      PQC_RL_PROBE_GET_1M: '10',
      PQC_RL_PROBE_LIVE_1M: '1',
      PQC_RL_PROBE_REFRESH_1M: '1',
    };
    const probeFn = vi.fn().mockResolvedValue(SAMPLE_RESULT);

    for (const badUrl of [
      '/api/check?domain=&refresh=1',
      '/api/check?domain=127.0.0.1&refresh=1',
      '/api/check?domain=not_a_valid_domain&refresh=1',
    ]) {
      const badRes = mockRes();
      await serveProbe(
        mockReq({ url: badUrl, headers: { host: 'pqc.yanqing.li' } }),
        badRes.res,
        null,
        { limiter, env, probeFn, isCachedFn: () => false }
      );
      expect(badRes.res.statusCode).toBe(400);
      expect(badRes.getJson().code).toBe('INVALID_DOMAIN');
    }

    expect(probeFn).not.toHaveBeenCalled();

    // Valid live force-refresh request still succeeds because invalid domains did not burn live/refresh quotas
    const validRes = mockRes();
    await serveProbe(
      mockReq({ url: '/api/check?domain=cloudflare.com&refresh=1', headers: { host: 'pqc.yanqing.li' } }),
      validRes.res,
      null,
      { limiter, env, probeFn, isCachedFn: () => false }
    );
    expect(validRes.res.statusCode).toBe(200);
    expect(probeFn).toHaveBeenCalledTimes(1);
  });

  it('returns 429 with Retry-After when per-IP limit is exceeded', async () => {
    const limiter = createMemoryRateLimiter();
    const env = { PQC_RL_PROBE_GET_1M: '2', PQC_RL_PROBE_LIVE_1M: '2' };
    const probeFn = vi.fn().mockResolvedValue(SAMPLE_RESULT);

    for (let i = 0; i < 2; i += 1) {
      const out = mockRes();
      await serveProbe(mockReq({ headers: { host: 'pqc.yanqing.li' } }), out.res, null, {
        limiter,
        env,
        probeFn,
        isCachedFn: () => false,
      });
      expect(out.res.statusCode).toBe(200);
    }

    const blocked = mockRes();
    await serveProbe(mockReq({ headers: { host: 'pqc.yanqing.li' } }), blocked.res, null, {
      limiter,
      env,
      probeFn,
      isCachedFn: () => false,
    });
    expect(blocked.res.statusCode).toBe(429);
    expect(blocked.getJson().code).toBe('RATE_LIMITED');
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(probeFn).toHaveBeenCalledTimes(2);
  });

  it('enforces per-domain forceRefresh cooldown across different IPs', async () => {
    const limiter = createMemoryRateLimiter();
    const probeFn = vi.fn().mockResolvedValue(SAMPLE_RESULT);
    const env = { PQC_TRUST_PROXY: 'vercel' };

    const first = mockRes();
    await serveProbe(
      mockReq({
        url: '/api/check?domain=cloudflare.com&refresh=1',
        headers: { host: 'pqc.yanqing.li', 'x-real-ip': '198.51.100.1' },
      }),
      first.res,
      null,
      { limiter, env, probeFn, isCachedFn: () => false }
    );
    expect(first.res.statusCode).toBe(200);

    const secondFromOtherIp = mockRes();
    await serveProbe(
      mockReq({
        url: '/api/check?domain=cloudflare.com&refresh=1',
        headers: { host: 'pqc.yanqing.li', 'x-real-ip': '198.51.100.2' },
      }),
      secondFromOtherIp.res,
      null,
      { limiter, env, probeFn, isCachedFn: () => false }
    );
    expect(secondFromOtherIp.res.statusCode).toBe(429);
    expect(secondFromOtherIp.getJson().code).toBe('RATE_LIMITED');
    expect(String(secondFromOtherIp.getJson().error)).toContain('该域名刚刚已重新探测');
    expect(probeFn).toHaveBeenCalledTimes(1);
  });

  it('omits X-RateLimit-* headers on CDN-cached 200 leaderboard responses but includes them on 429', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 11, 4, 12, 0, 0));
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 404 })));
    const limiter = createMemoryRateLimiter();
    const env = { PQC_RL_LEADERBOARD_1M: '1', PQC_RANK_PRIORITY_DOMAINS: 'example.com,*.example.com' };

    const okRes = mockRes();
    await serveLeaderboard(
      mockReq({ method: 'GET', url: '/api/leaderboard', headers: { host: 'pqc.yanqing.li' } }),
      okRes.res,
      null,
      { limiter, env }
    );
    expect(okRes.res.statusCode).toBe(200);
    expect(okRes.headers.get('cache-control')).toContain('s-maxage=60');
    expect(okRes.headers.get('cache-control')).toContain('stale-while-revalidate=300');
    expect(okRes.headers.get('x-ratelimit-remaining')).toBeUndefined();
    expect(okRes.headers.get('x-ratelimit-limit')).toBeUndefined();
    expect(okRes.headers.get('x-ratelimit-reset')).toBeUndefined();
    expect('priorityDomains' in okRes.getJson()).toBe(false);

    const limitedRes = mockRes();
    await serveLeaderboard(
      mockReq({ method: 'GET', url: '/api/leaderboard', headers: { host: 'pqc.yanqing.li' } }),
      limitedRes.res,
      null,
      { limiter, env }
    );
    expect(limitedRes.res.statusCode).toBe(429);
    expect(Number(limitedRes.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(limitedRes.headers.get('x-ratelimit-limit')).toBe('1');
    expect(limitedRes.headers.get('x-ratelimit-remaining')).toBe('0');
    expect(limitedRes.headers.get('x-ratelimit-reset')).toBeDefined();
  });

  it('CDN-caches non-refresh GET /api/check without X-RateLimit-* while keeping refresh and POST uncached', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 11, 4, 12, 0, 0));
    const limiter = createMemoryRateLimiter();
    const probeFn = vi.fn().mockResolvedValue(SAMPLE_RESULT);
    const env = {};

    const getRes = mockRes();
    await serveProbe(
      mockReq({
        method: 'GET',
        url: '/api/check?domain=cloudflare.com',
        headers: { host: 'pqc.yanqing.li' },
      }),
      getRes.res,
      null,
      { limiter, env, probeFn, isCachedFn: () => true }
    );
    expect(getRes.res.statusCode).toBe(200);
    expect(getRes.headers.get('cache-control')).toBe(
      'public, max-age=0, s-maxage=60, stale-while-revalidate=120'
    );
    expect(getRes.headers.get('x-ratelimit-limit')).toBeUndefined();
    expect(getRes.headers.get('x-ratelimit-remaining')).toBeUndefined();
    expect(getRes.headers.get('x-ratelimit-reset')).toBeUndefined();

    const refreshRes = mockRes();
    await serveProbe(
      mockReq({
        method: 'GET',
        url: '/api/check?domain=cloudflare.com&refresh=1',
        headers: { host: 'pqc.yanqing.li' },
      }),
      refreshRes.res,
      null,
      { limiter, env, probeFn, isCachedFn: () => false }
    );
    expect(refreshRes.res.statusCode).toBe(200);
    expect(refreshRes.headers.get('cache-control')).toBe('no-store');
    expect(refreshRes.headers.get('x-ratelimit-limit')).toBeDefined();

    const postRes = mockRes();
    await serveProbe(
      mockReq({
        method: 'POST',
        url: '/api/check?domain=cloudflare.com',
        headers: {
          host: 'pqc.yanqing.li',
          origin: 'https://pqc.yanqing.li',
          'x-pqc-client': 'web',
        },
      }),
      postRes.res,
      null,
      { limiter, env, probeFn, isCachedFn: () => true }
    );
    expect(postRes.res.statusCode).toBe(200);
    expect(postRes.headers.get('cache-control')).toBe('no-store');
    expect(postRes.headers.get('x-ratelimit-limit')).toBeDefined();
  });
});
