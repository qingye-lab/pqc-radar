import type { IncomingMessage, ServerResponse } from 'node:http';
import { normalizeDomain } from '../shared/domain.js';
import { PRESET_DOMAINS } from '../shared/presets.js';
import { parseRankPriorityDomains } from '../shared/rankingOrder.js';
import { isRankingDay, rankingDayEnd, rankingDayStart, type LeaderboardResponse, type RankedProbe } from '../shared/leaderboard.js';
import type { ProbeResponse } from '../shared/types.js';
import { applyCorsAndSecurityHeaders, evaluateRequestGuard } from './guard.js';
import { getPopularList } from './popular.js';
import { mapErrorStatus, peekCachedProbe, probeDomain } from './probe.js';
import { rankedProbe, type RankingStore } from './ranking.js';
import {
  applyRateLimitHeaders,
  getClientIp,
  getDefaultRateLimiter,
  getRateLimitRules,
  hashIdentifier,
  type RateLimitDecision,
  type RateLimiter,
} from './rateLimit.js';

export interface ServeOptions {
  limiter?: RateLimiter;
  env?: NodeJS.ProcessEnv;
  probeFn?: (rawDomain: string, options?: { forceRefresh?: boolean }) => Promise<ProbeResponse>;
  isCachedFn?: (rawDomain: string, options?: { forceRefresh?: boolean }) => boolean;
}

function sendJson(
  res: ServerResponse,
  statusCode: number,
  payload: unknown,
  cacheControl = 'no-store'
) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', cacheControl);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(JSON.stringify(payload));
}

function sendRateLimited(res: ServerResponse, decision: RateLimitDecision, customMessage?: string) {
  applyRateLimitHeaders(res, decision);
  sendJson(res, 429, {
    ok: false,
    code: 'RATE_LIMITED',
    retryAfterSec: decision.retryAfterSec,
    error: customMessage || `请求过于频繁，请 ${decision.retryAfterSec} 秒后重试`,
  });
}

export async function serveProbe(
  req: IncomingMessage,
  res: ServerResponse,
  store: RankingStore | null,
  options?: ServeOptions
) {
  const env = options?.env ?? process.env;
  const method = req.method || 'GET';
  const guard = evaluateRequestGuard(req, {
    requireWriteClient: method === 'POST',
    env,
  });
  applyCorsAndSecurityHeaders(res, guard.allowedOrigin, 'GET, POST, OPTIONS');

  if (method === 'OPTIONS') {
    if (!guard.ok) {
      res.statusCode = 403;
      res.end();
      return;
    }
    res.statusCode = 204;
    res.end();
    return;
  }

  if (method !== 'GET' && method !== 'POST') {
    sendJson(res, 405, { ok: false, code: 'METHOD_NOT_ALLOWED', error: '仅支持 GET 和 POST 请求' });
    return;
  }

  if (!guard.ok) {
    sendJson(res, 403, {
      ok: false,
      code: 'FORBIDDEN',
      error: guard.reason || '请求被安全策略拦截',
    });
    return;
  }

  const url = new URL(req.url || '/', 'http://localhost');
  const rawDomain = url.searchParams.get('domain') || '';
  const refresh = url.searchParams.get('refresh');
  const forceRefresh = refresh === '1' || refresh === 'true';

  const rateLimitDisabled = env.PQC_RATE_LIMIT_ENABLED === '0' || env.PQC_RATE_LIMIT_ENABLED === 'false';
  const limiter = options?.limiter ?? getDefaultRateLimiter();
  const rules = getRateLimitRules(env);
  const ipHash = hashIdentifier(getClientIp(req), env);

  if (!rateLimitDisabled) {
    // 1. Per-IP general request limit
    const baseRule = method === 'POST' ? rules.probePostMinute : rules.probeGetMinute;
    const baseDecision = await limiter.consume(ipHash, baseRule);
    applyRateLimitHeaders(res, baseDecision);
    if (!baseDecision.allowed) {
      sendRateLimited(res, baseDecision);
      return;
    }

    // 2. Sustained write limit for POST (leaderboard recording)
    if (method === 'POST') {
      const writeWindow = await limiter.consume(ipHash, rules.probePostTenMin);
      if (!writeWindow.allowed) {
        sendRateLimited(res, writeWindow);
        return;
      }
    }

    // 3. Force-refresh limits (per-IP + per-domain cooldown)
    if (forceRefresh) {
      const refreshDecision = await limiter.consume(ipHash, rules.probeRefreshMinute);
      if (!refreshDecision.allowed) {
        sendRateLimited(
          res,
          refreshDecision,
          `重测过于频繁，请 ${refreshDecision.retryAfterSec} 秒后重试`
        );
        return;
      }

      const parsed = normalizeDomain(rawDomain);
      if (parsed.ok) {
        const domainKey = hashIdentifier(`domain:${parsed.domain}`, env);
        const domainRefresh = await limiter.consume(domainKey, rules.probeRefreshDomain);
        if (!domainRefresh.allowed) {
          sendRateLimited(
            res,
            domainRefresh,
            `该域名刚刚已重新探测，请 ${domainRefresh.retryAfterSec} 秒后再试`
          );
          return;
        }
      }
    }

    // 4. Separate stricter limit for cache-miss live TLS probes
    const checkCached = options?.isCachedFn ?? peekCachedProbe;
    const willHitCache = checkCached(rawDomain, { forceRefresh });
    if (!willHitCache) {
      const liveDecision = await limiter.consume(ipHash, rules.probeLiveMinute);
      if (!liveDecision.allowed) {
        sendRateLimited(res, liveDecision);
        return;
      }
    }
  }

  try {
    const runProbe = options?.probeFn ?? probeDomain;
    const result = await runProbe(rawDomain, { forceRefresh });
    if (!result.ok) {
      if (result.code === 'RATE_LIMITED' && result.retryAfterSec) {
        res.setHeader('Retry-After', String(result.retryAfterSec));
      }
      sendJson(res, mapErrorStatus(result), result);
      return;
    }
    if (method === 'POST') {
      let ranked = false;
      if (store) {
        try {
          await store.save(rankedProbe(result));
          ranked = true;
        } catch {
          // Ranking availability does not determine whether a TLS probe succeeded.
        }
      }
      sendJson(res, 200, { ...result, ranked });
    } else {
      sendJson(res, 200, result);
    }
  } catch {
    sendJson(res, 500, { ok: false, code: 'INTERNAL_ERROR', error: '探测服务异常，请稍后重试' });
  }
}

export async function serveLeaderboard(
  req: IncomingMessage,
  res: ServerResponse,
  store: RankingStore | null,
  options?: ServeOptions
) {
  const env = options?.env ?? process.env;
  const guard = evaluateRequestGuard(req, { requireWriteClient: false, env });
  applyCorsAndSecurityHeaders(res, guard.allowedOrigin, 'GET, OPTIONS');

  if (req.method === 'OPTIONS') {
    if (!guard.ok) {
      res.statusCode = 403;
      res.end();
      return;
    }
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method !== 'GET') {
    sendJson(res, 405, { error: '仅支持 GET 请求' });
    return;
  }

  if (!guard.ok) {
    sendJson(res, 403, { error: guard.reason || '请求被安全策略拦截' });
    return;
  }

  const rateLimitDisabled = env.PQC_RATE_LIMIT_ENABLED === '0' || env.PQC_RATE_LIMIT_ENABLED === 'false';
  if (!rateLimitDisabled) {
    const limiter = options?.limiter ?? getDefaultRateLimiter();
    const rules = getRateLimitRules(env);
    const ipHash = hashIdentifier(getClientIp(req), env);
    const decision = await limiter.consume(ipHash, rules.leaderboardGetMinute);
    applyRateLimitHeaders(res, decision);
    if (!decision.allowed) {
      sendRateLimited(res, decision);
      return;
    }
  }

  const priorityDomains = parseRankPriorityDomains(env.PQC_RANK_PRIORITY_DOMAINS);
  const ranking: Promise<LeaderboardResponse['ranking']> = store
    ? store.list(priorityDomains).then((rows) => ({ status: 'ready' as const, rows })).catch(() => ({ status: 'unavailable', rows: [] }))
    : Promise.resolve({ status: 'disabled', rows: [] });
  const popular = getPopularList();
  const popularResults = store
    ? popular.then((list) => store.findByDomains((list?.domains ?? PRESET_DOMAINS).map(({ domain }) => domain)))
      .catch(() => [])
    : Promise.resolve([]);
  const [domainList, scores, results] = await Promise.all([popular, ranking, popularResults]);
  const now = Date.now();
  const cutoff = rankingDayStart(now);
  const isToday = ({ checkedAt }: RankedProbe) => isRankingDay(checkedAt, cutoff);
  const cacheControl = rankingDayEnd(now) - now > 60_000
    ? 'public, max-age=0, s-maxage=15, stale-while-revalidate=45'
    : 'no-store';
  sendJson(res, 200, {
    popular: domainList,
    popularResults: results.filter(isToday),
    priorityDomains,
    ranking: { ...scores, rows: scores.rows.filter(isToday) },
  } satisfies LeaderboardResponse, cacheControl);
}
