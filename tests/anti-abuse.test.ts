import type { IncomingMessage, ServerResponse } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runBatchProbe } from '../src/lib/api';
import { evaluateRequestGuard } from '../src/server/guard';
import { serveLeaderboard, serveProbe } from '../src/server/http';
import { createMemoryRateLimiter, createRedisRateLimiterFromEnv, getClientIp } from '../src/server/rateLimit';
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

  it('allows localhost http origins in local development', () => {
    const localPost = evaluateRequestGuard(
      mockReq({
        method: 'POST',
        headers: {
          host: 'localhost:5178',
          origin: 'http://localhost:5178',
          'x-pqc-client': 'web',
        },
      }),
      { requireWriteClient: true }
    );
    expect(localPost.ok).toBe(true);
    expect(localPost.allowedOrigin).toBe('http://localhost:5178');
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

  it('extracts trusted platform IP headers safely', () => {
    expect(
      getClientIp(
        mockReq({
          headers: {
            'x-vercel-forwarded-for': '198.51.100.7, 10.0.0.1',
            'x-forwarded-for': '203.0.113.99',
          },
        })
      )
    ).toBe('198.51.100.7');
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
      { limiter: createMemoryRateLimiter(), probeFn: async () => SAMPLE_RESULT }
    );

    expect(out.res.statusCode).toBe(403);
    expect(out.getJson().code).toBe('FORBIDDEN');
    expect(out.headers.get('access-control-allow-origin')).toBeUndefined();
    expect(out.headers.get('vary')).toBe('Origin');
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

    const first = mockRes();
    await serveProbe(
      mockReq({
        url: '/api/check?domain=cloudflare.com&refresh=1',
        headers: { host: 'pqc.yanqing.li', 'x-real-ip': '198.51.100.1' },
      }),
      first.res,
      null,
      { limiter, probeFn, isCachedFn: () => false }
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
      { limiter, probeFn, isCachedFn: () => false }
    );
    expect(secondFromOtherIp.res.statusCode).toBe(429);
    expect(secondFromOtherIp.getJson().code).toBe('RATE_LIMITED');
    expect(probeFn).toHaveBeenCalledTimes(1);
  });

  it('rate limits /api/leaderboard and sets CDN cache headers on success', async () => {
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
    expect(okRes.headers.get('cache-control')).toContain('s-maxage=15');
    expect('priorityDomains' in okRes.getJson()).toBe(false);

    const limitedRes = mockRes();
    await serveLeaderboard(
      mockReq({ method: 'GET', url: '/api/leaderboard', headers: { host: 'pqc.yanqing.li' } }),
      limitedRes.res,
      null,
      { limiter, env }
    );
    expect(limitedRes.res.statusCode).toBe(429);
  });
});

describe('client runBatchProbe rate-limit backoff', () => {
  it('stops batch execution immediately upon receiving 429 RATE_LIMITED', async () => {
    let calls = 0;
    const fetchMock = vi.fn().mockImplementation(async () => {
      calls += 1;
      if (calls === 1) {
        return new Response(JSON.stringify(SAMPLE_RESULT), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({ ok: false, code: 'RATE_LIMITED', error: '限流', retryAfterSec: 25 }),
        {
          status: 429,
          headers: { 'content-type': 'application/json', 'retry-after': '25' },
        }
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const domains = [
      { domain: 'a.example', label: 'a.example' },
      { domain: 'b.example', label: 'b.example' },
      { domain: 'c.example', label: 'c.example' },
      { domain: 'd.example', label: 'd.example' },
    ];

    const summary = await runBatchProbe(domains, () => {}, { concurrency: 1, pacingMs: 0 });
    expect(summary.rateLimited).toBe(true);
    expect(summary.retryAfterSec).toBe(25);
    expect(summary.completed).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
