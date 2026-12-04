import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPopularList, parseTrancoDomains, resetPopularCacheForTest } from '../src/server/popular';
import { createRedisRanking, createRedisRankingFromEnv, RANK_CANDIDATE_LIMIT } from '../src/server/ranking';
import { TRANCO_SNAPSHOT } from '../src/server/trancoSnapshot';
import { rankingDayStart, type RankedProbe } from '../src/shared/leaderboard';
import { scoringVersionAt } from '../src/shared/scoringPolicy';

function sampleRow(domain: string, score: number, measuredAt = new Date().toISOString()): RankedProbe {
  return {
    domain,
    displayDomain: domain,
    checkedAt: measuredAt,
    latencyMs: 25,
    protocol: 'TLSv1.3',
    authorized: true,
    keyExchange: { name: 'X25519MLKEM768', isPostQuantum: true },
    verdict: { grade: 'S', score, scoringVersion: scoringVersionAt(Date.parse(measuredAt)) },
  };
}

function makeTrancoCsv(count: number, prefix = 'site'): string {
  return Array.from({ length: count }, (_, idx) => `${idx + 1},${prefix}${idx + 1}.example`).join('\n');
}

beforeEach(() => {
  resetPopularCacheForTest();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetPopularCacheForTest();
});

describe('createRedisRanking', () => {
  it('returns null from createRedisRankingFromEnv when Redis credentials are absent', () => {
    expect(createRedisRankingFromEnv({})).toBeNull();
    expect(
      createRedisRankingFromEnv({
        UPSTASH_REDIS_REST_URL: 'https://redis.example',
        UPSTASH_REDIS_REST_TOKEN: 'tok',
      })
    ).not.toBeNull();
  });

  it('sends atomic EVAL on save() with Bearer authorization and expected arguments', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ result: 1 }), { status: 200 })
    );
    vi.stubGlobal('fetch', fetchMock);

    const store = createRedisRanking({ url: 'https://redis.example', token: 'secret-token' });
    const row = sampleRow('cloudflare.com', 98);
    await store.save(row);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://redis.example');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer secret-token');
    const cmd = JSON.parse(String(init.body)) as unknown[];
    expect(cmd[0]).toBe('EVAL');
    expect(cmd[2]).toBe(3);
    expect(cmd[7]).toBe('cloudflare.com');
    expect(cmd[9]).toBe(98);
  });

  it('skips corrupt/null rows and applies diversity cap on list()', async () => {
    const today = new Date(rankingDayStart() + 1000).toISOString();
    const rawRows = [
      JSON.stringify(sampleRow('s5.flood.example', 100, today)),
      '{corrupt-json',
      JSON.stringify(sampleRow('s4.flood.example', 100, today)),
      null,
      JSON.stringify(sampleRow('s3.flood.example', 100, today)),
      JSON.stringify(sampleRow('s2.flood.example', 100, today)),
      JSON.stringify(sampleRow('s1.flood.example', 100, today)),
      JSON.stringify(sampleRow('vip1.priority.example', 99, today)),
      JSON.stringify(sampleRow('vip2.priority.example', 99, today)),
      JSON.stringify(sampleRow('vip3.priority.example', 99, today)),
      JSON.stringify(sampleRow('clean.example', 90, today)),
    ];

    const fetchMock = vi.fn().mockImplementation(async () =>
      new Response(JSON.stringify({ result: rawRows }), { status: 200 })
    );
    vi.stubGlobal('fetch', fetchMock);

    const store = createRedisRanking({ url: 'https://redis.example', token: 'secret' });
    const listed = await store.list(['*.priority.example']);

    const cmd = JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body)) as unknown[];
    expect(cmd[7]).toBe(RANK_CANDIDATE_LIMIT);
    expect(cmd[8]).toBe('*.priority.example');

    expect(listed.filter(({ domain }) => domain.endsWith('.flood.example'))).toHaveLength(2);
    expect(listed.filter(({ domain }) => domain.endsWith('.priority.example'))).toHaveLength(3);
    expect(listed.some(({ domain }) => domain === 'clean.example')).toBe(true);
  });

  it('handles findByDomains() empty input and skips null/corrupt rows', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          result: [JSON.stringify(sampleRow('ok.example', 95)), null, 'not-json'],
        }),
        { status: 200 }
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    const store = createRedisRanking({ url: 'https://redis.example', token: 'secret' });
    expect(await store.findByDomains([])).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();

    const found = await store.findByDomains(['ok.example', 'missing.example', 'bad.example']);
    expect(found.map(({ domain }) => domain)).toEqual(['ok.example']);
  });

  it('throws on non-2xx HTTP status or Redis command errors', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('boom', { status: 503 })));
    const store = createRedisRanking({ url: 'https://redis.example', token: 'secret' });
    await expect(store.list()).rejects.toThrow('Ranking storage unavailable');

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: 'WRONGTYPE' }), { status: 200 }))
    );
    await expect(store.list()).rejects.toThrow('Ranking storage rejected the command');
  });
});

describe('popular Tranco list parsing & caching', () => {
  it('parseTrancoDomains skips invalid, blocked, and duplicate rows and fills from beyond line 100', () => {
    const lines: string[] = [
      '1,google.com',
      '2,127.0.0.1',
      '3,router.local',
      '4,google.com',
      'bad,invalid-rank.example',
    ];
    for (let i = 5; i <= 115; i += 1) {
      lines.push(`${i},domain${i}.example`);
    }

    const parsed = parseTrancoDomains(lines.join('\n'), 100);
    expect(parsed).toHaveLength(100);
    expect(parsed[0]).toEqual({ domain: 'google.com', rank: 1 });
    expect(parsed.some(({ domain }) => domain === '127.0.0.1' || domain === 'router.local')).toBe(false);
    expect(parsed[parsed.length - 1]).toEqual({ domain: 'domain103.example', rank: 103 });
  });

  it('uses Redis cached Tranco list on hit and skips fetching tranco-list.eu', async () => {
    const cachedList = {
      domains: parseTrancoDomains(makeTrancoCsv(60, 'cached'), 100),
      publishedOn: '2099-01-01',
      sourceUrl: 'https://tranco-list.eu/list/CACHE1',
    };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ result: JSON.stringify(cachedList) }), { status: 200 })
    );
    vi.stubGlobal('fetch', fetchMock);

    const list = await getPopularList({
      UPSTASH_REDIS_REST_URL: 'https://redis.example',
      UPSTASH_REDIS_REST_TOKEN: 'secret',
    });

    expect(list).toEqual(cachedList);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(calledUrl).toBe('https://redis.example');
    expect(JSON.parse(String(calledInit.body))).toEqual(['GET', 'pqc:tranco:top100']);
  });

  it('accepts Tranco list with >= 50 valid rows (even < 100) and writes it back to Redis', async () => {
    const csvWith60Valid = [
      makeTrancoCsv(60, 'fresh'),
      '61,127.0.0.1',
      '62,bad.local',
    ].join('\n');

    const fetchMock = vi.fn().mockImplementation(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === 'https://redis.example') {
        const body = JSON.parse(String(init?.body)) as string[];
        if (body[0] === 'GET') {
          return new Response(JSON.stringify({ result: null }), { status: 200 });
        }
        return new Response(JSON.stringify({ result: 'OK' }), { status: 200 });
      }
      if (url.includes('/api/lists/date/')) {
        return new Response(JSON.stringify({ list_id: 'FRESH1', available: true }), { status: 200 });
      }
      if (url.includes('/download/FRESH1/125')) {
        return new Response(csvWith60Valid, { status: 200 });
      }
      return new Response('', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const list = await getPopularList({
      UPSTASH_REDIS_REST_URL: 'https://redis.example',
      UPSTASH_REDIS_REST_TOKEN: 'secret',
    });

    expect(list).not.toBeNull();
    expect(list!.domains).toHaveLength(60);
    expect(list!.sourceUrl).toBe('https://tranco-list.eu/list/FRESH1');

    const redisSetCall = fetchMock.mock.calls.find(([url, init]) => {
      if (String(url) !== 'https://redis.example') return false;
      const body = JSON.parse(String((init as RequestInit | undefined)?.body)) as unknown[];
      return body[0] === 'SET';
    });
    expect(redisSetCall).toBeDefined();
    const setCmd = JSON.parse(String((redisSetCall![1] as RequestInit).body)) as unknown[];
    expect(setCmd[0]).toBe('SET');
    expect(setCmd[1]).toBe('pqc:tranco:top100');
    expect(setCmd[3]).toBe('EX');
    expect(setCmd[4]).toBe(21600);
  });

  it('falls back to bundled TRANCO_SNAPSHOT when Tranco fetch fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network timeout')));

    const list = await getPopularList({});
    expect(list).not.toBeNull();
    expect(list!.publishedOn).toBe(TRANCO_SNAPSHOT.date);
    expect(list!.sourceUrl).toBe(`https://tranco-list.eu/list/${TRANCO_SNAPSHOT.id}`);
    expect(list!.domains).toHaveLength(100);
  });
});
