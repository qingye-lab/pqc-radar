import dns from 'node:dns/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import net from 'node:net';
import tls from 'node:tls';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearProbeCache, probeDomain, type ProbeOptions } from '../src/server/probe';
import type { RankingStore } from '../src/server/ranking';
import {
  serveWarmPopular,
  warmPopularDomains,
  type WarmPopularProgressEvent,
  type WarmPopularSummary,
} from '../src/server/warmPopular';
import { rankingDayStart, type PopularList, type RankedProbe } from '../src/shared/leaderboard';
import { PRESET_DOMAINS } from '../src/shared/presets';
import { scoringVersionAt } from '../src/shared/scoringPolicy';
import type { ProbeResponse, ProbeResult } from '../src/shared/types';

function makePopularList(domains: string[], publishedOn = '2026-12-04'): PopularList {
  return {
    domains: domains.map((domain, idx) => ({ domain, rank: idx + 1 })),
    publishedOn,
    sourceUrl: 'https://tranco-list.eu/list/TEST1',
  };
}

function makeProbeResult(domain: string, nowMs = Date.now(), score = 97): ProbeResult {
  return {
    ok: true,
    domain,
    displayDomain: domain,
    resolvedIp: '93.184.216.34',
    protocol: 'TLSv1.3',
    keyExchange: {
      name: 'X25519MLKEM768',
      type: 'TLSGroup',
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
    latencyMs: 42,
    chain: [],
    inferredEdge: 'Cloudflare Edge / CA',
    verdict: {
      scoringVersion: scoringVersionAt(nowMs),
      grade: score >= 90 ? 'S' : 'A',
      score,
      rawScore: score,
      archetype: 'pqc',
      badgeText: score >= 90 ? 'S' : 'A',
      tagline: 'ok',
      hndlRisk: 'low',
      hndlLabel: '低',
      authIssueKind: 'ok',
      scoreBreakdown: [],
      highlights: [],
      recommendations: [],
      shareCaption: 'ok',
    },
    checkedAt: new Date(nowMs).toISOString(),
    cached: false,
  };
}

function makeRankedRow(
  domain: string,
  checkedAtMs: number,
  scoringVersion = scoringVersionAt(checkedAtMs)
): RankedProbe {
  return {
    domain,
    displayDomain: domain,
    checkedAt: new Date(checkedAtMs).toISOString(),
    latencyMs: 35,
    protocol: 'TLSv1.3',
    authorized: true,
    keyExchange: { name: 'X25519MLKEM768', isPostQuantum: true },
    verdict: { grade: 'S', score: 97, scoringVersion },
  };
}

function createMemoryStore(initialRows: RankedProbe[] = []): RankingStore & { rows: Map<string, RankedProbe> } {
  const rows = new Map<string, RankedProbe>(initialRows.map((row) => [row.domain, row]));
  return {
    rows,
    async save(row) {
      rows.set(row.domain, row);
    },
    async list() {
      return [...rows.values()];
    },
    async findByDomains(domains) {
      const found: RankedProbe[] = [];
      for (const domain of domains) {
        const row = rows.get(domain);
        if (row) found.push(row);
      }
      return found;
    },
  };
}

function mockReq(options: {
  method?: string;
  url?: string;
  headers?: Record<string, string>;
}): IncomingMessage {
  return {
    method: options.method ?? 'GET',
    url: options.url ?? '/api/cron/warm-popular',
    headers: options.headers ?? {},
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

afterEach(() => {
  clearProbeCache();
  vi.restoreAllMocks();
});

describe('warmPopularDomains', () => {
  it('probes domains in rank order, saves results, skips today entries unless force=true, and handles failures cleanly', async () => {
    const now = Date.now();
    const yesterday = rankingDayStart(now) - 60_000;
    const domains = ['first.example', 'second.example', 'third.example', 'fourth.example', 'fifth.example'];
    const store = createMemoryStore([
      makeRankedRow('second.example', now), // already measured today with current scoring version -> skip
      makeRankedRow('third.example', yesterday), // previous UTC day -> re-probe
      makeRankedRow('fourth.example', now, 'legacy-version'), // outdated scoring version -> re-probe
    ]);

    const probedOrder: string[] = [];
    const probeOptionsSeen: Array<ProbeOptions | undefined> = [];
    const events: WarmPopularProgressEvent[] = [];

    const probeFn = vi.fn(async (domain: string, opts?: ProbeOptions): Promise<ProbeResponse> => {
      probedOrder.push(domain);
      probeOptionsSeen.push(opts);
      if (domain === 'fifth.example') {
        return { ok: false, code: 'TIMEOUT', domain, error: 'timed out' };
      }
      return makeProbeResult(domain, now);
    });

    const summary = await warmPopularDomains({
      store,
      concurrency: 1,
      getPopularFn: async () => makePopularList(domains, '2026-12-04'),
      probeFn,
      onProgress: (ev) => events.push(ev),
    });

    expect(summary).toMatchObject({
      ok: true,
      publishedOn: '2026-12-04',
      total: 5,
      startOffset: 0,
      processed: 5,
      succeeded: 3,
      failed: 1,
      skippedExisting: 1,
      nextOffset: null,
      remaining: 0,
      storeAvailable: true,
    });

    expect(probedOrder).toEqual(['first.example', 'third.example', 'fourth.example', 'fifth.example']);
    for (const opts of probeOptionsSeen) {
      expect(opts).toEqual({
        forceRefresh: false,
        dnsTimeoutMs: 2000,
        tlsTimeoutMs: 3000,
        maxBudgetMs: 4500,
      });
    }

    expect(store.rows.has('first.example')).toBe(true);
    expect(store.rows.has('second.example')).toBe(true);
    expect(store.rows.has('third.example')).toBe(true);
    expect(store.rows.has('fourth.example')).toBe(true);
    expect(store.rows.has('fifth.example')).toBe(false);
    expect(store.rows.get('fourth.example')?.verdict.scoringVersion).toBe(scoringVersionAt(now));

    expect(events.map((e) => `${e.index}:${e.domain}:${e.status}`)).toEqual([
      '0:first.example:ok',
      '1:second.example:skipped',
      '2:third.example:ok',
      '3:fourth.example:ok',
      '4:fifth.example:error',
    ]);

    // With force: true, already-measured domains must be re-probed with forceRefresh: true.
    probedOrder.length = 0;
    probeFn.mockClear();

    const forced = await warmPopularDomains({
      store,
      force: true,
      concurrency: 1,
      getPopularFn: async () => makePopularList(domains.slice(0, 2), '2026-12-04'),
      probeFn,
    });

    expect(forced.skippedExisting).toBe(0);
    expect(forced.succeeded).toBe(2);
    expect(probedOrder).toEqual(['first.example', 'second.example']);
    expect(probeFn).toHaveBeenNthCalledWith(1, 'first.example', {
      forceRefresh: true,
      dnsTimeoutMs: 2000,
      tlsTimeoutMs: 3000,
      maxBudgetMs: 4500,
    });
  });

  it('stops cleanly when budgetMs is exhausted and resumes seamlessly on a second pass', async () => {
    const baseTime = rankingDayStart(Date.now()) + 120_000;
    let fakeNow = baseTime;
    vi.spyOn(Date, 'now').mockImplementation(() => fakeNow);

    const domains = ['d1.example', 'd2.example', 'd3.example', 'd4.example', 'd5.example'];
    const store = createMemoryStore();
    const probedPass1: string[] = [];

    const probeFn = vi.fn(async (domain: string): Promise<ProbeResponse> => {
      probedPass1.push(domain);
      // Each probe consumes 1,600ms of virtual wall-clock time.
      fakeNow += 1_600;
      return makeProbeResult(domain, fakeNow);
    });

    // budgetMs=3000 (minimum clamped value): after 2 probes (3,200ms elapsed), loop stops before index 2.
    const pass1 = await warmPopularDomains({
      store,
      concurrency: 1,
      budgetMs: 3_000,
      getPopularFn: async () => makePopularList(domains, '2026-12-04'),
      probeFn,
    });

    expect(pass1).toMatchObject({
      ok: true,
      total: 5,
      startOffset: 0,
      processed: 2,
      succeeded: 2,
      failed: 0,
      skippedExisting: 0,
      nextOffset: 2,
      remaining: 3,
      storeAvailable: true,
    });
    expect(probedPass1).toEqual(['d1.example', 'd2.example']);

    // Resume pass 2 from nextOffset (manual / CLI resume path).
    const probedPass2: string[] = [];
    const probeFnPass2 = vi.fn(async (domain: string): Promise<ProbeResponse> => {
      probedPass2.push(domain);
      fakeNow += 500;
      return makeProbeResult(domain, fakeNow);
    });

    const pass2 = await warmPopularDomains({
      store,
      offset: pass1.nextOffset ?? 0,
      concurrency: 2,
      budgetMs: 10_000,
      getPopularFn: async () => makePopularList(domains, '2026-12-04'),
      probeFn: probeFnPass2,
    });

    expect(pass2).toMatchObject({
      ok: true,
      total: 5,
      startOffset: 2,
      processed: 3,
      succeeded: 3,
      failed: 0,
      skippedExisting: 0,
      nextOffset: null,
      remaining: 0,
      storeAvailable: true,
    });
    expect(probedPass2).toEqual(['d3.example', 'd4.example', 'd5.example']);
    expect(store.rows.size).toBe(5);

    // Also verify Vercel Cron ?pass=2 pattern (starting at offset 0 skips all 5 already-warmed domains).
    const cronPass2Probe = vi.fn(async (domain: string): Promise<ProbeResponse> => makeProbeResult(domain, fakeNow));
    const cronPass2 = await warmPopularDomains({
      store,
      offset: 0,
      concurrency: 4,
      budgetMs: 10_000,
      getPopularFn: async () => makePopularList(domains, '2026-12-04'),
      probeFn: cronPass2Probe,
    });

    expect(cronPass2).toMatchObject({
      processed: 5,
      succeeded: 0,
      skippedExisting: 5,
      nextOffset: null,
      remaining: 0,
    });
    expect(cronPass2Probe).not.toHaveBeenCalled();
  });

  it('falls back to PRESET_DOMAINS when popular list is null and tolerates store save errors', async () => {
    const failingStore: RankingStore = {
      async save() {
        throw new Error('Redis write timeout');
      },
      async list() {
        return [];
      },
      async findByDomains() {
        return [];
      },
    };

    const probeFn = vi.fn(async (domain: string): Promise<ProbeResponse> => makeProbeResult(domain));
    const summary = await warmPopularDomains({
      store: failingStore,
      limit: 3,
      concurrency: 2,
      getPopularFn: async () => null,
      probeFn,
    });

    expect(summary.publishedOn).toBeNull();
    expect(summary.total).toBe(PRESET_DOMAINS.length);
    expect(summary.processed).toBe(3);
    expect(summary.succeeded).toBe(3);
    expect(summary.nextOffset).toBe(3);
    expect(summary.remaining).toBe(PRESET_DOMAINS.length - 3);
    expect(probeFn.mock.calls.map((c) => c[0])).toEqual(PRESET_DOMAINS.slice(0, 3).map((d) => d.domain));
  });
});

describe('serveWarmPopular HTTP handler', () => {
  it('returns 503 when CRON_SECRET is unset or blank', async () => {
    const res1 = mockRes();
    await serveWarmPopular(mockReq({ method: 'GET' }), res1.res, null, { env: {} });
    expect(res1.res.statusCode).toBe(503);
    expect(res1.headers.get('cache-control')).toBe('no-store');
    expect(res1.getJson()).toEqual({
      ok: false,
      error: 'CRON_SECRET 未配置，无法执行定时预热任务',
    });

    const res2 = mockRes();
    await serveWarmPopular(mockReq({ method: 'POST' }), res2.res, null, {
      env: { CRON_SECRET: '   ' },
    });
    expect(res2.res.statusCode).toBe(503);
  });

  it('returns 401 on missing, malformed, or wrong Bearer token', async () => {
    const env = { CRON_SECRET: 'super-secret-cron-token-123' };

    const badHeaders: Array<Record<string, string>> = [
      {},
      { authorization: 'Basic dXNlcjpwYXNz' },
      { authorization: 'Bearer ' },
      { authorization: 'Bearer wrong' },
      { authorization: 'Bearer super-secret-cron-token-124' },
    ];
    for (const headers of badHeaders) {
      const m = mockRes();
      await serveWarmPopular(mockReq({ method: 'GET', headers }), m.res, null, { env });
      expect(m.res.statusCode).toBe(401);
      expect(m.headers.get('cache-control')).toBe('no-store');
      expect(m.getJson()).toEqual({
        ok: false,
        error: '未授权的定时任务调用',
      });
    }
  });

  it('returns 405 on unsupported HTTP methods such as PUT', async () => {
    const m = mockRes();
    await serveWarmPopular(
      mockReq({
        method: 'PUT',
        headers: { authorization: 'Bearer valid-secret' },
      }),
      m.res,
      null,
      { env: { CRON_SECRET: 'valid-secret' } }
    );
    expect(m.res.statusCode).toBe(405);
    expect(m.headers.get('allow')).toBe('GET, POST');
    expect(m.getJson().ok).toBe(false);
  });

  it('returns 200 on GET and POST with valid Bearer token and parses query parameters', async () => {
    const store = createMemoryStore();
    const env = { CRON_SECRET: 'valid-secret-xyz' };
    const domains = ['a.example', 'b.example', 'c.example', 'd.example'];
    const probeFn = vi.fn(async (domain: string): Promise<ProbeResponse> => makeProbeResult(domain));
    const getPopularFn = async () => makePopularList(domains, '2026-12-04');

    const getRes = mockRes();
    await serveWarmPopular(
      mockReq({
        method: 'GET',
        url: '/api/cron/warm-popular?offset=1&limit=2&concurrency=3&budgetMs=12000',
        headers: { authorization: 'Bearer valid-secret-xyz' },
      }),
      getRes.res,
      store,
      { env, getPopularFn, probeFn }
    );

    expect(getRes.res.statusCode).toBe(200);
    expect(getRes.headers.get('cache-control')).toBe('no-store');
    expect(getRes.getJson<WarmPopularSummary>()).toMatchObject({
      ok: true,
      publishedOn: '2026-12-04',
      total: 4,
      startOffset: 1,
      processed: 2,
      succeeded: 2,
      failed: 0,
      skippedExisting: 0,
      nextOffset: 3,
      remaining: 1,
      storeAvailable: true,
    });
    expect(probeFn.mock.calls.map((c) => c[0])).toEqual(['b.example', 'c.example']);

    // POST with force=1 re-probes b.example even though it was just stored
    probeFn.mockClear();
    const postRes = mockRes();
    await serveWarmPopular(
      mockReq({
        method: 'POST',
        url: '/api/cron/warm-popular?offset=1&limit=1&force=1',
        headers: { authorization: 'Bearer valid-secret-xyz' },
      }),
      postRes.res,
      store,
      { env, getPopularFn, probeFn }
    );

    expect(postRes.res.statusCode).toBe(200);
    expect(postRes.getJson<WarmPopularSummary>()).toMatchObject({
      ok: true,
      startOffset: 1,
      processed: 1,
      succeeded: 1,
      skippedExisting: 0,
      nextOffset: 2,
      remaining: 2,
    });
    expect(probeFn).toHaveBeenCalledWith('b.example', expect.objectContaining({ forceRefresh: true }));
  });
});

describe('probeDomain custom timeout options', () => {
  it('honors custom tlsTimeoutMs and maxBudgetMs to fail fast on unresponsive hosts', async () => {
    const blackhole = net.createServer((sock) => {
      sock.on('error', () => {});
    });

    const port = await new Promise<number>((resolve) => {
      blackhole.listen(0, '127.0.0.1', () => {
        resolve((blackhole.address() as net.AddressInfo).port);
      });
    });

    const realTlsConnect = tls.connect.bind(tls);
    vi.spyOn(dns.Resolver.prototype, 'getServers').mockReturnValue(['1.1.1.1']);
    vi.spyOn(dns.Resolver.prototype, 'resolve4').mockResolvedValue(['93.184.216.34']);
    vi.spyOn(dns.Resolver.prototype, 'resolve6').mockRejectedValue(
      Object.assign(new Error('ENODATA'), { code: 'ENODATA' })
    );
    vi.spyOn(tls, 'connect').mockImplementation(((opts: tls.ConnectionOptions) => {
      if (opts.host === '93.184.216.34') {
        return realTlsConnect({ ...opts, host: '127.0.0.1', port });
      }
      return realTlsConnect(opts);
    }) as typeof tls.connect);

    try {
      const startedAt = Date.now();
      const res = await probeDomain('blackhole.example', {
        dnsTimeoutMs: 500,
        tlsTimeoutMs: 120,
        maxBudgetMs: 300,
      });
      const elapsed = Date.now() - startedAt;

      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.code).toBe('TIMEOUT');
      }
      expect(elapsed).toBeLessThan(1500);
    } finally {
      blackhole.close();
    }
  });
});
