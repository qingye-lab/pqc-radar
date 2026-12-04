import { normalizeDomain } from '../shared/domain.js';
import type { PopularList } from '../shared/leaderboard.js';
import { redisRestConfig } from './redisConfig.js';
import { TRANCO_SNAPSHOT } from './trancoSnapshot.js';

const BASE = 'https://tranco-list.eu';
const LIMIT = 100;
const FETCH_BUFFER = 25;
const MIN_VALID_DOMAINS = 50;
const FETCH_TIMEOUT_MS = 2500;
const DAY = 24 * 60 * 60 * 1000;
const REDIS_TRANCO_KEY = 'pqc:tranco:top100';
const REDIS_TRANCO_TTL_SEC = 21600;
const REDIS_READ_TIMEOUT_MS = 600;
const REDIS_WRITE_TIMEOUT_MS = 1000;

export function parseTrancoDomains(csv: string, limit = LIMIT): PopularList['domains'] {
  const seen = new Set<string>();
  const domains: PopularList['domains'] = [];
  for (const line of csv.trim().split(/\r?\n/)) {
    if (domains.length >= limit) break;
    const [order, value] = line.split(',');
    const rank = Number(order?.trim());
    if (!Number.isInteger(rank) || rank < 1 || !value) continue;
    const parsed = normalizeDomain(value);
    if (!parsed.ok || seen.has(parsed.domain)) continue;
    seen.add(parsed.domain);
    domains.push({ domain: parsed.domain, rank });
  }
  return domains;
}

function buildSnapshotList(): PopularList {
  return {
    domains: parseTrancoDomains(TRANCO_SNAPSHOT.csv, LIMIT),
    publishedOn: TRANCO_SNAPSHOT.date,
    sourceUrl: `${BASE}/list/${TRANCO_SNAPSHOT.id}`,
  };
}

let lastList: PopularList = buildSnapshotList();
let nextUpdate = 0;
let inFlight: Promise<PopularList | null> | null = null;

export function resetPopularCacheForTest(): void {
  lastList = buildSnapshotList();
  nextUpdate = 0;
  inFlight = null;
}

function isValidPopularList(value: unknown): value is PopularList {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<PopularList>;
  if (
    typeof candidate.publishedOn !== 'string' ||
    typeof candidate.sourceUrl !== 'string' ||
    !Array.isArray(candidate.domains) ||
    candidate.domains.length < MIN_VALID_DOMAINS
  ) {
    return false;
  }
  return candidate.domains.every(
    (item) =>
      Boolean(item) &&
      typeof item === 'object' &&
      typeof item.domain === 'string' &&
      item.domain.length > 0 &&
      typeof item.rank === 'number' &&
      Number.isInteger(item.rank) &&
      item.rank >= 1
  );
}

async function readRedisPopularList(env: NodeJS.ProcessEnv): Promise<PopularList | null> {
  const config = redisRestConfig(env);
  if (!config) return null;
  try {
    const res = await fetch(config.url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(['GET', REDIS_TRANCO_KEY]),
      signal: AbortSignal.timeout(REDIS_READ_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const payload = (await res.json()) as { result?: string | null; error?: string };
    if (payload.error || typeof payload.result !== 'string' || !payload.result) {
      return null;
    }
    const parsed: unknown = JSON.parse(payload.result);
    return isValidPopularList(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function writeRedisPopularList(list: PopularList, env: NodeJS.ProcessEnv): void {
  const config = redisRestConfig(env);
  if (!config) return;
  void fetch(config.url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(['SET', REDIS_TRANCO_KEY, JSON.stringify(list), 'EX', REDIS_TRANCO_TTL_SEC]),
    signal: AbortSignal.timeout(REDIS_WRITE_TIMEOUT_MS),
  }).catch(() => {});
}

async function fetchList(): Promise<PopularList | null> {
  const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  const now = new Date();
  // Tranco generates its daily list from 22:00 UTC. Try the last likely publication first.
  const firstOffset = now.getUTCHours() >= 22 ? 0 : 1;
  for (const daysAgo of [firstOffset, firstOffset + 1]) {
    const date = new Date(now.getTime() - daysAgo * DAY).toISOString().slice(0, 10);
    const meta = await fetch(`${BASE}/api/lists/date/${date}`, { signal });
    if (meta.status === 404) continue;
    if (!meta.ok) throw new Error('Tranco metadata unavailable');
    const { list_id: id, available } = await meta.json() as { list_id?: string; available?: boolean };
    if (!available || !id || !/^[a-z0-9]+$/i.test(id)) continue;

    const csv = await fetch(`${BASE}/download/${id}/${LIMIT + FETCH_BUFFER}`, { signal });
    if (!csv.ok) throw new Error('Tranco list unavailable');
    const domains = parseTrancoDomains(await csv.text(), LIMIT);
    if (domains.length >= MIN_VALID_DOMAINS) {
      return { domains, publishedOn: date, sourceUrl: `${BASE}/list/${id}` };
    }
  }
  return null;
}

export function getPopularList(env: NodeJS.ProcessEnv = process.env): Promise<PopularList | null> {
  if (Date.now() < nextUpdate) return Promise.resolve(lastList);
  if (inFlight) return inFlight;

  inFlight = (async () => {
    const cached = await readRedisPopularList(env);
    if (cached) {
      if (cached.publishedOn >= lastList.publishedOn) lastList = cached;
      nextUpdate = Date.now() + 6 * 60 * 60 * 1000;
      return lastList;
    }

    const fresh = await fetchList().catch(() => null);
    if (fresh) {
      if (fresh.publishedOn >= lastList.publishedOn) lastList = fresh;
      writeRedisPopularList(fresh, env);
    }
    nextUpdate = Date.now() + (fresh ? 6 * 60 * 60 * 1000 : 5 * 60 * 1000);
    return lastList;
  })().finally(() => {
    inFlight = null;
  });
  return inFlight;
}
