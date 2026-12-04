import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import net from 'node:net';
import { redisRestConfig } from './redisConfig.js';

export interface RateLimitRule {
  readonly name: string;
  readonly limit: number;
  readonly windowMs: number;
}

export interface RateLimitDecision {
  readonly allowed: boolean;
  readonly limit: number;
  readonly remaining: number;
  readonly resetAt: number;
  readonly retryAfterSec: number;
  readonly rule: string;
}

export interface RateLimiter {
  consume(subject: string, rule: RateLimitRule, now?: number): Promise<RateLimitDecision>;
}

function readPositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function getRateLimitRules(env: NodeJS.ProcessEnv = process.env): {
  readonly probeGetMinute: RateLimitRule;
  readonly probeLiveMinute: RateLimitRule;
  readonly probePostMinute: RateLimitRule;
  readonly probePostTenMin: RateLimitRule;
  readonly probeRefreshMinute: RateLimitRule;
  readonly probeRefreshDomain: RateLimitRule;
  readonly leaderboardGetMinute: RateLimitRule;
} {
  return {
    probeGetMinute: {
      name: 'probe_get_1m',
      limit: readPositiveInt(env.PQC_RL_PROBE_GET_1M, 60),
      windowMs: 60_000,
    },
    probeLiveMinute: {
      name: 'probe_live_1m',
      limit: readPositiveInt(env.PQC_RL_PROBE_LIVE_1M, 30),
      windowMs: 60_000,
    },
    probePostMinute: {
      name: 'probe_post_1m',
      limit: readPositiveInt(env.PQC_RL_PROBE_POST_1M, 15),
      windowMs: 60_000,
    },
    probePostTenMin: {
      name: 'probe_post_10m',
      limit: readPositiveInt(env.PQC_RL_PROBE_POST_10M, 60),
      windowMs: 10 * 60_000,
    },
    probeRefreshMinute: {
      name: 'probe_refresh_1m',
      limit: readPositiveInt(env.PQC_RL_PROBE_REFRESH_1M, 6),
      windowMs: 60_000,
    },
    probeRefreshDomain: {
      name: 'probe_refresh_domain_30s',
      limit: 1,
      windowMs: readPositiveInt(env.PQC_RL_REFRESH_COOLDOWN_SEC, 30) * 1000,
    },
    leaderboardGetMinute: {
      name: 'leaderboard_get_1m',
      limit: readPositiveInt(env.PQC_RL_LEADERBOARD_1M, 30),
      windowMs: 60_000,
    },
  };
}

function firstValidIp(headerValue: string | string[] | undefined): string | null {
  if (!headerValue) return null;
  const raw = Array.isArray(headerValue) ? headerValue.join(',') : headerValue;
  for (const part of raw.split(',')) {
    const candidate = part.trim().replace(/^\[|\]$/g, '');
    if (candidate && net.isIP(candidate) !== 0) {
      return candidate;
    }
  }
  return null;
}

export function getClientIp(req: IncomingMessage): string {
  const headers = req.headers;
  return (
    firstValidIp(headers['x-vercel-forwarded-for']) ||
    firstValidIp(headers['cf-connecting-ip']) ||
    firstValidIp(headers['x-real-ip']) ||
    firstValidIp(headers['x-forwarded-for']) ||
    firstValidIp(req.socket?.remoteAddress) ||
    'unknown'
  );
}

const PROCESS_SALT = crypto.randomBytes(16).toString('hex');

export function hashIdentifier(raw: string, env: NodeJS.ProcessEnv = process.env): string {
  const secret =
    env.PQC_RATE_LIMIT_SECRET ||
    redisRestConfig(env)?.token ||
    PROCESS_SALT;
  return crypto.createHmac('sha256', secret).update(raw).digest('hex').slice(0, 24);
}

interface MemoryBucket {
  count: number;
  resetAt: number;
}

export function createMemoryRateLimiter(options?: { maxEntries?: number }): RateLimiter {
  const maxEntries = options?.maxEntries ?? 10_000;
  const buckets = new Map<string, MemoryBucket>();

  function prune(now: number): void {
    for (const [key, entry] of buckets) {
      if (entry.resetAt <= now) {
        buckets.delete(key);
      }
    }
    while (buckets.size >= maxEntries) {
      const oldestKey = buckets.keys().next().value;
      if (!oldestKey) break;
      buckets.delete(oldestKey);
    }
  }

  return {
    async consume(subject, rule, now = Date.now()) {
      const key = `${rule.name}:${subject}`;
      const existing = buckets.get(key);
      if (!existing || existing.resetAt <= now) {
        if (buckets.size >= maxEntries) prune(now);
        const resetAt = now + rule.windowMs;
        buckets.set(key, { count: 1, resetAt });
        return {
          allowed: true,
          limit: rule.limit,
          remaining: Math.max(0, rule.limit - 1),
          resetAt,
          retryAfterSec: Math.max(1, Math.ceil(rule.windowMs / 1000)),
          rule: rule.name,
        };
      }

      existing.count += 1;
      const allowed = existing.count <= rule.limit;
      const remaining = Math.max(0, rule.limit - existing.count);
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      return {
        allowed,
        limit: rule.limit,
        remaining,
        resetAt: existing.resetAt,
        retryAfterSec,
        rule: rule.name,
      };
    },
  };
}

const REDIS_FIXED_WINDOW_LUA = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return {current, ttl}
`;

export function createRedisRateLimiterFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  fallback: RateLimiter = createMemoryRateLimiter()
): RateLimiter {
  const config = redisRestConfig(env);
  if (!config) return fallback;
  const { url, token } = config;

  return {
    async consume(subject, rule, now = Date.now()) {
      const key = `pqc:rl:${rule.name}:${subject}`;
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(['EVAL', REDIS_FIXED_WINDOW_LUA, 1, key, rule.windowMs]),
          signal: AbortSignal.timeout(800),
        });
        if (!res.ok) throw new Error(`Redis status ${res.status}`);
        const payload = (await res.json()) as { result?: [number | string, number | string]; error?: string };
        if (payload.error || !Array.isArray(payload.result) || payload.result.length < 2) {
          throw new Error('Invalid Redis rate limit response');
        }
        const count = Number(payload.result[0]);
        const ttlMs = Math.max(1000, Number(payload.result[1]) || rule.windowMs);
        const resetAt = now + ttlMs;
        return {
          allowed: count <= rule.limit,
          limit: rule.limit,
          remaining: Math.max(0, rule.limit - count),
          resetAt,
          retryAfterSec: Math.max(1, Math.ceil(ttlMs / 1000)),
          rule: rule.name,
        };
      } catch {
        // Fail open to bounded in-memory limiter if Upstash Redis is temporarily unreachable.
        return fallback.consume(subject, rule, now);
      }
    },
  };
}

let defaultLimiter: RateLimiter | null = null;

export function getDefaultRateLimiter(): RateLimiter {
  defaultLimiter ??= createRedisRateLimiterFromEnv();
  return defaultLimiter;
}

export function applyRateLimitHeaders(res: ServerResponse, decision: RateLimitDecision): void {
  res.setHeader('X-RateLimit-Limit', String(decision.limit));
  res.setHeader('X-RateLimit-Remaining', String(decision.remaining));
  res.setHeader('X-RateLimit-Reset', String(Math.ceil(decision.resetAt / 1000)));
  if (!decision.allowed) {
    res.setHeader('Retry-After', String(decision.retryAfterSec));
  }
}
