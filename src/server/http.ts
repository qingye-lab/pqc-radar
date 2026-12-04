import type { IncomingMessage, ServerResponse } from 'node:http';
import { normalizeDomain } from '../shared/domain.js';
import { PRESET_DOMAINS } from '../shared/presets.js';
import { isRankingDay, rankingDayEnd, rankingDayStart, type LeaderboardResponse, type RankedProbe } from '../shared/leaderboard.js';
import type { ProbeResponse } from '../shared/types.js';
import { applyCorsAndSecurityHeaders, evaluateRequestGuard } from './guard.js';
import { getPopularList } from './popular.js';
import { mapErrorStatus, peekCachedProbe, probeDomain } from './probe.js';
import { rankedProbe, type RankingStore } from './ranking.js';
import { parseRankPriorityDomains } from './rankingOrder.js';
import {
  applyRateLimitHeaders,
  consumeRateLimits,
  getClientIp,
  getDefaultRateLimiter,
  getRateLimitRules,
  hashIdentifier,
  type RateLimitCheck,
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

  let url: URL;
  try {
    url = new URL(req.url || '/', 'http://localhost');
  } catch {
    sendJson(res, 400, { ok: false, code: 'INVALID_DOMAIN', error: '请求地址格式无效' });
    return;
  }

  const rawDomain = url.searchParams.get('domain') || '';
  const refresh = url.searchParams.get('refresh');
  const forceRefresh = refresh === '1' || refresh === 'true';

  const rateLimitDisabled = env.PQC_RATE_LIMIT_ENABLED === '0' || env.PQC_RATE_LIMIT_ENABLED === 'false';
  const limiter = options?.limiter ?? getDefaultRateLimiter();
  const rules = getRateLimitRules(env);
  const ipHash = hashIdentifier(getClientIp(req, env), env);

  // Step 1: Base IP rate limit (batched into 1 round-trip for POST)
  let baseRateLimitDecision: RateLimitDecision | null = null;
  if (!rateLimitDisabled) {
    const baseChecks: RateLimitCheck[] = method === 'POST'
      ? [
          { subject: ipHash, rule: rules.probePostMinute },
          { subject: ipHash, rule: rules.probePostTenMin },
        ]
      : [{ subject: ipHash, rule: rules.probeGetMinute }];

    const baseDecisions = await consumeRateLimits(limiter, baseChecks);
    const blockedBase = baseDecisions.find((d) => !d.allowed);
    if (blockedBase) {
      sendRateLimited(res, blockedBase);
      return;
    }

    baseRateLimitDecision = baseDecisions.reduce((tightest, current) =>
      current.remaining < tightest.remaining ? current : tightest
    );
  }

  // Step 2: Validate domain before consuming live probe or refresh quotas
  if (!rawDomain || rawDomain.length > 300) {
    if (baseRateLimitDecision) applyRateLimitHeaders(res, baseRateLimitDecision);
    sendJson(res, 400, {
      ok: false,
      code: 'INVALID_DOMAIN',
      error: !rawDomain ? '请输入要检测的域名，例如 cloudflare.com' : '域名格式无效或长度超限',
    });
    return;
  }

  const parsed = normalizeDomain(rawDomain);
  if (!parsed.ok) {
    if (baseRateLimitDecision) applyRateLimitHeaders(res, baseRateLimitDecision);
    sendJson(res, 400, {
      ok: false,
      code: 'INVALID_DOMAIN',
      error: parsed.error,
    });
    return;
  }

  // Step 3: IP-level live & refresh limits in 1 single batch
  if (!rateLimitDisabled) {
    const checkCached = options?.isCachedFn ?? peekCachedProbe;
    const willHitCache = checkCached(rawDomain, { forceRefresh });
    const ipActionChecks: RateLimitCheck[] = [];
    if (forceRefresh) {
      ipActionChecks.push({ subject: ipHash, rule: rules.probeRefreshMinute });
    }
    if (!willHitCache) {
      ipActionChecks.push({ subject: ipHash, rule: rules.probeLiveMinute });
    }

    if (ipActionChecks.length > 0) {
      const actionDecisions = await consumeRateLimits(limiter, ipActionChecks);
      const refreshDecision = forceRefresh ? actionDecisions[0] : undefined;
      const liveDecision = !willHitCache ? actionDecisions[forceRefresh ? 1 : 0] : undefined;

      if (refreshDecision && !refreshDecision.allowed) {
        sendRateLimited(
          res,
          refreshDecision,
          `重测过于频繁，请 ${refreshDecision.retryAfterSec} 秒后重试`
        );
        return;
      }

      if (liveDecision && !liveDecision.allowed) {
        sendRateLimited(res, liveDecision);
        return;
      }
    }

    // Step 4: Global per-domain refresh lock (only after all IP-level checks passed)
    if (forceRefresh) {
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

  try {
    const runProbe = options?.probeFn ?? probeDomain;
    const result = await runProbe(rawDomain, { forceRefresh });
    if (!result.ok) {
      if (baseRateLimitDecision) applyRateLimitHeaders(res, baseRateLimitDecision);
      if (result.code === 'RATE_LIMITED' && result.retryAfterSec) {
        res.setHeader('Retry-After', String(result.retryAfterSec));
      }
      sendJson(res, mapErrorStatus(result), result);
      return;
    }
    if (method === 'POST') {
      if (baseRateLimitDecision) applyRateLimitHeaders(res, baseRateLimitDecision);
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
      const now = Date.now();
      const probeCacheControl =
        !forceRefresh && rankingDayEnd(now) - now > 180_000
          ? 'public, max-age=0, s-maxage=60, stale-while-revalidate=120'
          : 'no-store';
      if (probeCacheControl === 'no-store' && baseRateLimitDecision) {
        applyRateLimitHeaders(res, baseRateLimitDecision);
      }
      sendJson(res, 200, result, probeCacheControl);
    }
  } catch {
    if (baseRateLimitDecision) applyRateLimitHeaders(res, baseRateLimitDecision);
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

  let rateLimitDecision: RateLimitDecision | null = null;
  const rateLimitDisabled = env.PQC_RATE_LIMIT_ENABLED === '0' || env.PQC_RATE_LIMIT_ENABLED === 'false';
  if (!rateLimitDisabled) {
    const limiter = options?.limiter ?? getDefaultRateLimiter();
    const rules = getRateLimitRules(env);
    const ipHash = hashIdentifier(getClientIp(req, env), env);
    rateLimitDecision = await limiter.consume(ipHash, rules.leaderboardGetMinute);
    if (!rateLimitDecision.allowed) {
      sendRateLimited(res, rateLimitDecision);
      return;
    }
  }

  const priorityDomains = parseRankPriorityDomains(env.PQC_RANK_PRIORITY_DOMAINS);
  const ranking: Promise<LeaderboardResponse['ranking']> = store
    ? store.list(priorityDomains).then((rows) => ({ status: 'ready' as const, rows })).catch(() => ({ status: 'unavailable', rows: [] }))
    : Promise.resolve({ status: 'disabled', rows: [] });
  const popular = getPopularList(env);
  const popularResults = store
    ? popular.then((list) => store.findByDomains((list?.domains ?? PRESET_DOMAINS).map(({ domain }) => domain)))
      .catch(() => [])
    : Promise.resolve([]);
  const [domainList, scores, results] = await Promise.all([popular, ranking, popularResults]);
  const now = Date.now();
  const cutoff = rankingDayStart(now);
  const isToday = ({ checkedAt }: RankedProbe) => isRankingDay(checkedAt, cutoff);
  const msUntilDayEnd = rankingDayEnd(now) - now;
  const cacheControl = msUntilDayEnd > 360_000
    ? 'public, max-age=0, s-maxage=60, stale-while-revalidate=300'
    : msUntilDayEnd > 60_000
      ? 'public, max-age=0, s-maxage=15, stale-while-revalidate=45'
      : 'no-store';
  if (cacheControl === 'no-store' && rateLimitDecision) {
    applyRateLimitHeaders(res, rateLimitDecision);
  }
  sendJson(res, 200, {
    popular: domainList,
    popularResults: results.filter(isToday),
    ranking: { ...scores, rows: scores.rows.filter(isToday) },
  } satisfies LeaderboardResponse, cacheControl);
}
