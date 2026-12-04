import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLocalRanking } from '../src/server/localRanking';
import { orderRankedSites, parseRankPriorityDomains } from '../src/server/rankingOrder';
import { rankingDayStart, type RankedProbe } from '../src/shared/leaderboard';
import { CHROME_P256_CA_EFFECTIVE_AT, scoringVersionAt } from '../src/shared/scoringPolicy';

const DAY = 24 * 60 * 60 * 1000;
const directories: string[] = [];

function row(domain: string, score: number, measuredAt: string): RankedProbe {
  return {
    domain,
    displayDomain: domain,
    checkedAt: measuredAt,
    latencyMs: 30,
    protocol: 'TLSv1.3',
    authorized: true,
    keyExchange: { name: 'X25519', isPostQuantum: false },
    verdict: { grade: 'A', score, scoringVersion: scoringVersionAt(Date.parse(measuredAt)) },
  };
}

afterEach(() => {
  vi.useRealTimers();
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe('local ranking', () => {
  it('persists scores across connections and keeps the most recent result per domain', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'pqc-ranking-test-'));
    directories.push(directory);
    const path = join(directory, 'scores.sqlite');
    const now = Date.now();
    const stamp = (offset: number) => new Date(now + offset).toISOString();
    const store = createLocalRanking(path);

    try {
      await store.save(row('one.example', 90, stamp(-2)));
      await store.save(row('two.example', 85, stamp(-1)));
      await store.save(row('one.example', 80, stamp(0)));
      await store.save(row('one.example', 95, stamp(-1)));
      await store.save(row('stale.example', 99, stamp(-31 * DAY)));
    } finally {
      store.close();
    }

    const reopened = createLocalRanking(path);
    try {
      expect((await reopened.list()).map(({ domain, verdict }) => [domain, verdict.score]))
        .toEqual([['two.example', 85], ['one.example', 80]]);
    } finally {
      reopened.close();
    }
  });
  it('cleans previous UTC day records across scoring versions at midnight', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'pqc-rank-policy-test-'));
    directories.push(directory);
    const path = join(directory, 'scores.sqlite');
    const before = CHROME_P256_CA_EFFECTIVE_AT - 1000;
    const at = CHROME_P256_CA_EFFECTIVE_AT;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(before);

    const original = new DatabaseSync(path);
    original.exec('CREATE TABLE leaderboard (domain TEXT PRIMARY KEY, measured_at INTEGER, score INTEGER, payload TEXT)');
    original.prepare('INSERT INTO leaderboard VALUES (?, ?, ?, ?)').run('legacy.example', before, 100, '{}');
    original.close();

    const store = createLocalRanking(path);
    try {
      await store.save(row('current.example', 96, new Date(before).toISOString()));
      expect((await store.list()).map(({ domain }) => domain)).toEqual(['current.example']);
      vi.setSystemTime(at);
      expect(await store.list()).toEqual([]);
      await store.save(row('current.example', 54, new Date(at).toISOString()));
      expect((await store.list()).map(({ verdict }) => verdict.score)).toEqual([54]);
    } finally {
      store.close();
    }

    const snapshot = new DatabaseSync(path);
    try {
      expect(snapshot.prepare('SELECT score FROM leaderboard WHERE domain = ?').get('legacy.example')).toBeUndefined();
      expect(snapshot.prepare('SELECT count(*) AS count FROM scored_leaderboard').get()?.count).toBe(1);
    } finally {
      snapshot.close();
    }
  });

  it('applies configured tie priority before limiting the public ranking and finds snapshots outside it', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'pqc-rank-priority-test-'));
    directories.push(directory);
    const store = createLocalRanking(join(directory, 'scores.sqlite'));
    const today = new Date(rankingDayStart() + 1).toISOString();
    try {
      const others = Array.from({ length: 101 }, (_, index) => `z${index}.example`);
      for (const domain of others) await store.save(row(domain, 80, today));
      await store.save(row('docs.priority.example', 80, today));
      await store.save(row('higher.example', 81, today));
      await store.save(row('lower.priority.example', 79, today));

      expect((await store.list()).some(({ domain }) => domain === 'docs.priority.example')).toBe(false);
      expect((await store.list(['*.priority.example'])).slice(0, 2).map(({ domain }) => domain))
        .toEqual(['higher.example', 'docs.priority.example']);
      expect((await store.findByDomains(['absent.example', 'lower.priority.example'])).map(({ domain }) => domain))
        .toEqual(['lower.priority.example']);
    } finally {
      store.close();
    }
  });

});

it('defaults to no hardcoded priority domains and parses configurable lists cleanly', () => {
  expect(parseRankPriorityDomains()).toEqual([]);
  expect(parseRankPriorityDomains('')).toEqual([]);
  expect(parseRankPriorityDomains('  ')).toEqual([]);
  expect(parseRankPriorityDomains('["news.example", "*.priority.example"]')).toEqual([
    'news.example',
    '*.priority.example',
  ]);
  expect(parseRankPriorityDomains(['news.example', '*.priority.example'])).toEqual([
    'news.example',
    '*.priority.example',
  ]);

  const patterns = parseRankPriorityDomains('news.example,*.priority.example,https://bad.example,*.priority.example');
  expect(patterns).toEqual(['news.example', '*.priority.example']);
  const date = new Date().toISOString();
  expect(orderRankedSites([
    row('priority.example', 80, date),
    row('fake-priority.example', 80, date),
    row('www.priority.example', 80, date),
    row('news.example', 80, date),
    row('lower.priority.example', 79, date),
  ], patterns).map(({ domain }) => domain))
    .toEqual(['www.priority.example', 'news.example', 'priority.example', 'fake-priority.example', 'lower.priority.example']);
});
