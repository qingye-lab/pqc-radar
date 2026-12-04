import type { ProbeResponse, ProbeResult } from '../shared/types';

export const CLIENT_HEADER_NAME = 'X-PQC-Client';
export const CLIENT_HEADER_VALUE = 'web';

function parseRetryAfter(response: Response, fallback?: number): number | undefined {
  if (typeof fallback === 'number' && Number.isFinite(fallback) && fallback > 0) {
    return Math.ceil(fallback);
  }
  const raw = response.headers.get('Retry-After');
  if (!raw) return undefined;
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds > 0) return Math.ceil(seconds);
  const dateMs = Date.parse(raw);
  if (!Number.isNaN(dateMs)) {
    const diff = Math.ceil((dateMs - Date.now()) / 1000);
    return diff > 0 ? diff : 1;
  }
  return undefined;
}

export async function checkDomain(
  domain: string,
  options?: { forceRefresh?: boolean; signal?: AbortSignal; record?: boolean }
): Promise<ProbeResponse> {
  const params = new URLSearchParams({ domain: domain.trim() });
  if (options?.forceRefresh) {
    params.set('refresh', '1');
  }

  try {
    const response = await fetch(`/api/check?${params.toString()}`, {
      method: options?.record ? 'POST' : 'GET',
      headers: {
        Accept: 'application/json',
        [CLIENT_HEADER_NAME]: CLIENT_HEADER_VALUE,
      },
      signal: options?.signal,
    });

    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const data = (await response.json()) as ProbeResponse;
      if (!data.ok && response.status === 429) {
        const retryAfterSec = parseRetryAfter(response, data.retryAfterSec);
        return {
          ...data,
          code: 'RATE_LIMITED',
          retryAfterSec,
          error:
            data.error ||
            (retryAfterSec
              ? `请求过于频繁，请 ${retryAfterSec} 秒后重试`
              : '请求过于频繁，请稍后重试'),
        };
      }
      return data;
    }

    if (response.status === 429) {
      const retryAfterSec = parseRetryAfter(response);
      return {
        ok: false,
        code: 'RATE_LIMITED',
        retryAfterSec,
        error: retryAfterSec
          ? `请求过于频繁，请 ${retryAfterSec} 秒后重试`
          : '请求过于频繁，请稍后重试',
      };
    }

    if (response.status === 403) {
      return {
        ok: false,
        code: 'FORBIDDEN',
        error: '请求被拦截，请从本站页面发起检测',
      };
    }

    return {
      ok: false,
      code: 'INTERNAL_ERROR',
      error: `探测服务返回异常状态（HTTP ${response.status}）`,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return {
        ok: false,
        code: 'TIMEOUT',
        error: '扫描已取消',
      };
    }
    return {
      ok: false,
      code: 'INTERNAL_ERROR',
      error: err instanceof Error ? `网络请求失败：${err.message}` : '网络请求失败',
    };
  }
}

export interface BatchItemState {
  domain: string;
  label: string;
  status: 'idle' | 'scanning' | 'done' | 'error';
  result?: ProbeResult;
  error?: string;
}

export interface BatchProbeSummary {
  completed: number;
  aborted: boolean;
  rateLimited: boolean;
  retryAfterSec?: number;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Probes a list of domains concurrently with bounded concurrency (default 3),
 * gentle pacing, and immediate halt when the server signals rate limiting.
 */
export async function runBatchProbe(
  domains: Array<{ domain: string; label: string }>,
  onProgress: (domain: string, update: Partial<BatchItemState>) => void,
  options?: {
    concurrency?: number;
    pacingMs?: number;
    forceRefresh?: boolean;
    signal?: AbortSignal;
  }
): Promise<BatchProbeSummary> {
  const concurrency = Math.max(1, options?.concurrency ?? 3);
  const pacingMs = Math.max(0, options?.pacingMs ?? 120);
  const internalController = new AbortController();
  const onParentAbort = () => internalController.abort();
  options?.signal?.addEventListener('abort', onParentAbort, { once: true });

  let cursor = 0;
  let completed = 0;
  let rateLimited = false;
  let retryAfterSec: number | undefined;

  async function worker() {
    while (cursor < domains.length) {
      if (internalController.signal.aborted || rateLimited) return;
      const idx = cursor;
      cursor += 1;
      const target = domains[idx];

      if (idx > 0 && pacingMs > 0) {
        await sleep(pacingMs, internalController.signal);
        if (internalController.signal.aborted || rateLimited) return;
      }

      onProgress(target.domain, { status: 'scanning', error: undefined });
      const res = await checkDomain(target.domain, {
        forceRefresh: options?.forceRefresh,
        signal: internalController.signal,
      });

      if (internalController.signal.aborted) {
        if (rateLimited) {
          onProgress(target.domain, { status: 'idle', error: undefined });
        }
        return;
      }

      if (res.ok) {
        completed += 1;
        onProgress(target.domain, { status: 'done', result: res, error: undefined });
      } else if (res.code === 'RATE_LIMITED') {
        rateLimited = true;
        retryAfterSec = res.retryAfterSec;
        onProgress(target.domain, { status: 'idle', error: undefined });
        internalController.abort();
        return;
      } else {
        completed += 1;
        onProgress(target.domain, { status: 'error', error: res.error });
      }
    }
  }

  try {
    const workers = Array.from({ length: Math.min(concurrency, domains.length) }, () => worker());
    await Promise.all(workers);
  } finally {
    options?.signal?.removeEventListener('abort', onParentAbort);
  }

  return {
    completed,
    aborted: Boolean(options?.signal?.aborted),
    rateLimited,
    retryAfterSec,
  };
}
