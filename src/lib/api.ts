import type { ProbeResponse } from '../shared/types';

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
