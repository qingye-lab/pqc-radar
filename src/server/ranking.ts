import { rankingDayEnd, rankingDayStart, type RankedProbe } from '../shared/leaderboard.js';
import { scoringVersionAt } from '../shared/scoringPolicy.js';
import type { ProbeResult } from '../shared/types.js';
import { applyDomainDiversityCap, orderRankedSites } from './rankingOrder.js';
import { redisRestConfig } from './redisConfig.js';

export const RANK_LIMIT = 100;
export const RANK_CANDIDATE_LIMIT = RANK_LIMIT * 3;
export const RANK_CAPACITY = 2000;

export interface RankingStore {
  save(row: RankedProbe): Promise<void>;
  list(priorityDomains?: readonly string[]): Promise<RankedProbe[]>;
  findByDomains(domains: readonly string[]): Promise<RankedProbe[]>;
}

export function rankedProbe(result: ProbeResult): RankedProbe {
  const { domain, displayDomain, checkedAt, latencyMs, protocol, authorized, keyExchange, verdict } = result;
  return {
    domain, displayDomain, checkedAt, latencyMs, protocol, authorized,
    keyExchange: { name: keyExchange.name, isPostQuantum: keyExchange.isPostQuantum },
    verdict: { grade: verdict.grade, score: verdict.score, scoringVersion: verdict.scoringVersion },
  };
}

// All three Redis keys are updated atomically. A domain has at most one entry,
// and an older probe completing late cannot replace a more recent result.
const REMOVE = `
local function remove(domains)
  for _, domain in ipairs(domains) do
    redis.call('ZREM', KEYS[1], domain)
    redis.call('ZREM', KEYS[2], domain)
    redis.call('HDEL', KEYS[3], domain)
  end
end
remove(redis.call('ZRANGEBYSCORE', KEYS[2], '-inf', '(' .. ARGV[1]))
`;

const SAVE = REMOVE + `
local domain = ARGV[2]
local timestamp = tonumber(ARGV[3])
local previous = redis.call('ZSCORE', KEYS[2], domain)
if timestamp >= tonumber(ARGV[1]) and timestamp < tonumber(ARGV[7]) * 1000 and (not previous or timestamp > tonumber(previous)) then
  redis.call('ZADD', KEYS[1], ARGV[4], domain)
  redis.call('ZADD', KEYS[2], timestamp, domain)
  redis.call('HSET', KEYS[3], domain, ARGV[5])
end
local overflow = redis.call('ZCARD', KEYS[2]) - tonumber(ARGV[6])
if overflow > 0 then remove(redis.call('ZRANGE', KEYS[2], 0, overflow - 1)) end
for _, key in ipairs(KEYS) do redis.call('EXPIREAT', key, ARGV[7]) end
return 1
`;

const LIST = REMOVE + `
local limit = math.min(300, tonumber(ARGV[2]) or 300)
local domains = {}
if #ARGV == 2 then
  domains = redis.call('ZREVRANGE', KEYS[1], 0, limit - 1)
else
  local entries = redis.call('ZREVRANGE', KEYS[1], 0, -1, 'WITHSCORES')
  local score = nil
  local priority = {}
  local rest = {}
  local function append(group)
    for _, domain in ipairs(group) do
      if #domains == limit then break end
      table.insert(domains, domain)
    end
  end
  for i = 1, #entries, 2 do
    local domain = entries[i]
    local scoreAt = entries[i + 1]
    if scoreAt ~= score then
      append(priority)
      append(rest)
      if #domains == limit then break end
      priority = {}
      rest = {}
      score = scoreAt
    end
    local match = false
    for j = 3, #ARGV do
      local range = ARGV[j]
      if string.sub(range, 1, 2) == '*.' then
        match = string.sub(domain, -(#range - 1)) == string.sub(range, 2)
      else
        match = domain == range
      end
      if match then break end
    end
    table.insert(match and priority or rest, domain)
  end
  append(priority)
  append(rest)
end
if #domains == 0 then return {} end
return redis.call('HMGET', KEYS[3], unpack(domains))
`;

const FIND_BY_DOMAINS = REMOVE + `
return redis.call('HMGET', KEYS[3], unpack(ARGV, 2))
`;

function decodeRows(rows: Array<string | null>): RankedProbe[] {
  const decoded: RankedProbe[] = [];
  for (const row of rows) {
    if (!row) continue;
    try {
      const parsed = JSON.parse(row) as RankedProbe;
      if (
        parsed &&
        typeof parsed === 'object' &&
        typeof parsed.domain === 'string' &&
        parsed.verdict &&
        typeof parsed.verdict === 'object' &&
        typeof parsed.verdict.score === 'number'
      ) {
        decoded.push(parsed);
      }
    } catch {
      // Skip corrupted rows instead of failing the entire leaderboard response.
    }
  }
  return decoded;
}

export function createRedisRanking(config: { url: string; token: string }): RankingStore {
  const { url, token } = config;

  async function evalScript<T>(version: string, script: string, ...args: Array<string | number>): Promise<T> {
    const prefix = `pqc:rank:{${version}}`;
    const keys = [`${prefix}:scores`, `${prefix}:timestamps`, `${prefix}:rows`];
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(['EVAL', script, keys.length, ...keys, ...args]),
      signal: AbortSignal.timeout(1200),
    });
    if (!res.ok) throw new Error('Ranking storage unavailable');
    const response = await res.json() as { result?: T; error?: string };
    if (response.error || response.result === undefined) throw new Error('Ranking storage rejected the command');
    return response.result;
  }

  return {
    async save(row) {
      const now = Date.now();
      await evalScript(
        row.verdict.scoringVersion, SAVE, rankingDayStart(now), row.domain, Date.parse(row.checkedAt),
        row.verdict.score, JSON.stringify(row), RANK_CAPACITY, rankingDayEnd(now) / 1000,
      );
    },
    async list(priorityDomains: readonly string[] = []) {
      const rows = decodeRows(await evalScript<Array<string | null>>(
        scoringVersionAt(Date.now()), LIST, rankingDayStart(), RANK_CANDIDATE_LIMIT, ...priorityDomains,
      ));
      return applyDomainDiversityCap(orderRankedSites(rows, priorityDomains), priorityDomains, RANK_LIMIT);
    },
    async findByDomains(domains) {
      if (!domains.length) return [];
      return decodeRows(await evalScript<Array<string | null>>(
        scoringVersionAt(Date.now()), FIND_BY_DOMAINS, rankingDayStart(), ...domains,
      ));
    },
  };
}

export function createRedisRankingFromEnv(env: NodeJS.ProcessEnv = process.env): RankingStore | null {
  const config = redisRestConfig(env);
  if (!config) return null;
  return createRedisRanking(config);
}
