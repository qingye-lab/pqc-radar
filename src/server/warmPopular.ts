import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { isRankingDay, rankingDayStart } from '../shared/leaderboard.js';
import { PRESET_DOMAINS } from '../shared/presets.js';
import { scoringVersionAt } from '../shared/scoringPolicy.js';
import { getPopularList } from './popular.js';
import { probeDomain } from './probe.js';
import { rankedProbe, type RankingStore } from './ranking.js';

const DEFAULT_LIMIT = 100;
const MIN_LIMIT = 1;
const MAX_LIMIT = 100;
const DEFAULT_CONCURRENCY = 6;
const MIN_CONCURRENCY = 1;
const MAX_CONCURRENCY = 10;
const DEFAULT_BUDGET_MS = 48_000;
const MIN_BUDGET_MS = 3_000;
const MAX_BUDGET_MS = 55_000;

const WARM_DNS_TIMEOUT_MS = 2000;
const WARM_TLS_TIMEOUT_MS = 3000;
const WARM_PROBE_BUDGET_MS = 4500;

export interface WarmPopularProgressEvent {
  index: number;
  total: number;
  domain: string;
  status: 'skipped' | 'ok' | 'error';
  grade?: string;
  score?: number;
  keyExchange?: string;
  latencyMs?: number;
  error?: string;
}

export interface WarmPopularOptions {
  store: RankingStore | null;
  env?: NodeJS.ProcessEnv;
  force?: boolean;
  offset?: number;
  limit?: number;
  concurrency?: number;
  budgetMs?: number;
  getPopularFn?: typeof getPopularList;
  probeFn?: typeof probeDomain;
  onProgress?: (event: WarmPopularProgressEvent) => void;
}

export interface WarmPopularSummary {
  ok: true;
  publishedOn: string | null;
  total: number;
  startOffset: number;
  processed: number;
  succeeded: number;
  failed: number;
  skippedExisting: number;
  nextOffset: number | null;
  remaining: number;
  durationMs: number;
  storeAvailable: boolean;
}

export interface ServeWarmPopularOptions {
  env?: NodeJS.ProcessEnv;
  getPopularFn?: typeof getPopularList;
  probeFn?: typeof probeDomain;
}

function clampInt(value: number | undefined, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(value)));
}

export async function warmPopularDomains(options: WarmPopularOptions): Promise<WarmPopularSummary> {
  const startedAt = Date.now();
  const env = options.env ?? process.env;
  const store = options.store;
  const force = Boolean(options.force);
  const getPopular = options.getPopularFn ?? getPopularList;
  const runProbe = options.probeFn ?? probeDomain;

  const limit = clampInt(options.limit, DEFAULT_LIMIT, MIN_LIMIT, MAX_LIMIT);
  const concurrency = clampInt(options.concurrency, DEFAULT_CONCURRENCY, MIN_CONCURRENCY, MAX_CONCURRENCY);
  const budgetMs = clampInt(options.budgetMs, DEFAULT_BUDGET_MS, MIN_BUDGET_MS, MAX_BUDGET_MS);

  const popular = await getPopular(env);
  const domains = (popular?.domains ?? PRESET_DOMAINS).map((item) => item.domain);
  const publishedOn = popular?.publishedOn ?? null;
  const total = domains.length;
  const startOffset = clampInt(options.offset, 0, 0, total);
  const endIndex = Math.min(total, startOffset + limit);

  const now = Date.now();
  const cutoff = rankingDayStart(now);
  const expectedScoringVersion = scoringVersionAt(now);
  const existingToday = new Set<string>();

  if (store && domains.length > 0 && startOffset < endIndex) {
    try {
      const existing = await store.findByDomains(domains);
      for (const row of existing) {
        if (
          isRankingDay(row.checkedAt, cutoff) &&
          row.verdict.scoringVersion === expectedScoringVersion
        ) {
          existingToday.add(row.domain);
        }
      }
    } catch {
      // Proceed without skipping if reading existing rows transiently fails.
    }
  }

  const deadline = startedAt + budgetMs;
  let cursor = startOffset;
  let stoppedByBudget = false;
  let processed = 0;
  let succeeded = 0;
  let failed = 0;
  let skippedExisting = 0;

  const worker = async () => {
    while (true) {
      if (cursor >= endIndex) break;
      if (Date.now() >= deadline) {
        stoppedByBudget = true;
        break;
      }

      const index = cursor;
      cursor += 1;
      const domain = domains[index];

      if (!force && existingToday.has(domain)) {
        processed += 1;
        skippedExisting += 1;
        options.onProgress?.({
          index,
          total,
          domain,
          status: 'skipped',
        });
        continue;
      }

      try {
        const res = await runProbe(domain, {
          forceRefresh: force,
          dnsTimeoutMs: WARM_DNS_TIMEOUT_MS,
          tlsTimeoutMs: WARM_TLS_TIMEOUT_MS,
          maxBudgetMs: WARM_PROBE_BUDGET_MS,
        });

        if (res.ok) {
          if (store) {
            try {
              await store.save(rankedProbe(res));
            } catch {
              // Ignore individual storage write failures so warming continues.
            }
          }
          processed += 1;
          succeeded += 1;
          options.onProgress?.({
            index,
            total,
            domain,
            status: 'ok',
            grade: res.verdict.grade,
            score: res.verdict.score,
            keyExchange: res.keyExchange.name,
            latencyMs: res.latencyMs,
          });
        } else {
          processed += 1;
          failed += 1;
          options.onProgress?.({
            index,
            total,
            domain,
            status: 'error',
            error: res.error,
          });
        }
      } catch (err) {
        processed += 1;
        failed += 1;
        options.onProgress?.({
          index,
          total,
          domain,
          status: 'error',
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  };

  const workerCount = Math.min(concurrency, Math.max(0, endIndex - startOffset));
  if (workerCount > 0) {
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
  }

  const nextOffset = stoppedByBudget
    ? (cursor < total ? cursor : null)
    : (endIndex < total ? endIndex : null);
  const remaining = nextOffset === null ? 0 : Math.max(0, total - nextOffset);

  return {
    ok: true,
    publishedOn,
    total,
    startOffset,
    processed,
    succeeded,
    failed,
    skippedExisting,
    nextOffset,
    remaining,
    durationMs: Math.max(0, Date.now() - startedAt),
    storeAvailable: store !== null,
  };
}

function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(JSON.stringify(payload));
}

function extractBearerToken(header: string | string[] | undefined): string | null {
  const raw = Array.isArray(header) ? header[0] : header;
  if (typeof raw !== 'string') return null;
  const match = /^Bearer\s+(.+)$/i.exec(raw.trim());
  if (!match) return null;
  const token = match[1].trim();
  return token.length > 0 ? token : null;
}

function timingSafeTokenEqual(provided: string, expected: string): boolean {
  const providedDigest = crypto.createHash('sha256').update(provided).digest();
  const expectedDigest = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(providedDigest, expectedDigest);
}

function parseQueryInt(value: string | null, min: number, max: number): number | undefined {
  if (value === null || value.trim() === '') return undefined;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return undefined;
  return Math.max(min, Math.min(max, parsed));
}

export async function serveWarmPopular(
  req: IncomingMessage,
  res: ServerResponse,
  store: RankingStore | null,
  options?: ServeWarmPopularOptions
): Promise<void> {
  const method = req.method || 'GET';
  if (method !== 'GET' && method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    sendJson(res, 405, { ok: false, error: '仅支持 GET 和 POST 请求' });
    return;
  }

  const env = options?.env ?? process.env;
  const secret = env.CRON_SECRET?.trim();
  if (!secret) {
    sendJson(res, 503, { ok: false, error: 'CRON_SECRET 未配置，无法执行定时预热任务' });
    return;
  }

  const token = extractBearerToken(req.headers.authorization);
  if (!token || !timingSafeTokenEqual(token, secret)) {
    sendJson(res, 401, { ok: false, error: '未授权的定时任务调用' });
    return;
  }

  let url: URL;
  try {
    url = new URL(req.url || '/', 'http://localhost');
  } catch {
    sendJson(res, 400, { ok: false, error: '请求地址格式无效' });
    return;
  }

  const offset = parseQueryInt(url.searchParams.get('offset'), 0, 10_000);
  const limit = parseQueryInt(url.searchParams.get('limit'), MIN_LIMIT, MAX_LIMIT);
  const budgetMs = parseQueryInt(url.searchParams.get('budgetMs'), MIN_BUDGET_MS, MAX_BUDGET_MS);
  const concurrency = parseQueryInt(url.searchParams.get('concurrency'), MIN_CONCURRENCY, MAX_CONCURRENCY);
  const forceParam = url.searchParams.get('force');
  const force = forceParam === '1' || forceParam === 'true';

  try {
    const summary = await warmPopularDomains({
      store,
      env,
      offset,
      limit,
      budgetMs,
      concurrency,
      force,
      getPopularFn: options?.getPopularFn,
      probeFn: options?.probeFn,
    });
    sendJson(res, 200, summary);
  } catch (err) {
    sendJson(res, 500, {
      ok: false,
      error: err instanceof Error ? err.message : '定时预热任务执行失败',
    });
  }
}
