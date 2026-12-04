import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkDomain, CLIENT_HEADER_NAME, CLIENT_HEADER_VALUE } from '../src/lib/api';
import {
  certificateStatus,
  certificateValidity,
  formatCheckedAt,
  keyExchangeStatus,
  keyExchangeType,
  shareResultCaption,
  shareResultUrl,
} from '../src/lib/report';
import type { ProbeResult } from '../src/shared/types';

function makeProbeResult(overrides: Partial<ProbeResult> = {}): ProbeResult {
  return {
    ok: true,
    domain: 'example.com',
    displayDomain: 'example.com',
    resolvedIp: '93.184.216.34',
    protocol: 'TLSv1.3',
    keyExchange: {
      name: 'X25519MLKEM768',
      type: 'Hybrid',
      size: 1184,
      isPostQuantum: true,
      isHybrid: true,
      summary: 'Hybrid PQC',
    },
    cipher: {
      name: 'TLS_AES_256_GCM_SHA384',
      standardName: 'TLS_AES_256_GCM_SHA384',
      version: 'TLSv1.3',
    },
    alpn: 'h2',
    authorized: true,
    authorizationError: null,
    latencyMs: 42,
    chain: [
      {
        role: 'leaf',
        subjectCN: 'example.com',
        subjectO: null,
        issuerCN: 'Example CA',
        issuerO: 'Example Inc',
        validFrom: '2026-01-01T00:00:00Z',
        validTo: '2027-01-01T00:00:00Z',
        daysRemaining: 90,
        publicKeyType: 'ECDSA',
        publicKeyDetail: 'ECDSA P-384',
        keyBits: 384,
        sanCount: 1,
        fingerprint256: 'AA:BB',
      },
    ],
    inferredEdge: null,
    verdict: {
      scoringVersion: '2026-12.2',
      grade: 'S',
      score: 100,
      rawScore: 100,
      archetype: '标准混合握手已验证',
      badgeText: '标准混合握手已验证',
      tagline: '本次握手已协商标准化混合组，探针证书校验通过。',
      hndlRisk: 'low',
      hndlLabel: '已观察到标准混合密钥交换',
      authIssueKind: 'ok',
      scoreBreakdown: [],
      highlights: [],
      recommendations: [],
      shareCaption: 'example.com · S 级 100/100',
    },
    checkedAt: '2026-12-04T08:30:00.000Z',
    cached: false,
    ...overrides,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('checkDomain API client', () => {
  it('sends GET with client header by default and returns 200 JSON result', async () => {
    const sample = makeProbeResult();
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(sample), {
        status: 200,
        headers: { 'content-type': 'application/json; charset=utf-8' },
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const res = await checkDomain('  example.com  ');
    expect(res).toEqual(sample);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/check?domain=example.com');
    expect(init.method).toBe('GET');
    expect((init.headers as Record<string, string>).Accept).toBe('application/json');
    expect((init.headers as Record<string, string>)[CLIENT_HEADER_NAME]).toBe(CLIENT_HEADER_VALUE);
  });

  it('uses POST when record is true and appends refresh=1 when forceRefresh is true', async () => {
    const sample = makeProbeResult({ ranked: true });
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(sample), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const res = await checkDomain('example.com', { record: true, forceRefresh: true });
    expect(res).toEqual(sample);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/check?domain=example.com&refresh=1');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)[CLIENT_HEADER_NAME]).toBe('web');
  });

  it('handles 429 JSON responses with retryAfterSec', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: false,
          code: 'RATE_LIMITED',
          retryAfterSec: 29.2,
          error: '冷却中，请稍后再试',
        }),
        {
          status: 429,
          headers: { 'content-type': 'application/json' },
        }
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    const res = await checkDomain('example.com');
    expect(res).toEqual({
      ok: false,
      code: 'RATE_LIMITED',
      retryAfterSec: 30,
      error: '冷却中，请稍后再试',
    });
  });

  it('handles 429 non-JSON responses with integer Retry-After header', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response('Too Many Requests', {
        status: 429,
        headers: {
          'content-type': 'text/plain',
          'Retry-After': '45',
        },
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const res = await checkDomain('example.com');
    expect(res).toEqual({
      ok: false,
      code: 'RATE_LIMITED',
      retryAfterSec: 45,
      error: '请求过于频繁，请 45 秒后重试',
    });
  });

  it('handles 429 non-JSON responses with HTTP-date Retry-After header', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-04T10:00:00.000Z'));
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response('Too Many Requests', {
          status: 429,
          headers: {
            'content-type': 'text/plain',
            'Retry-After': 'Fri, 04 Dec 2026 10:01:15 GMT',
          },
        })
      )
      .mockResolvedValueOnce(
        new Response('Too Many Requests', {
          status: 429,
          headers: {
            'content-type': 'text/plain',
            'Retry-After': 'Fri, 04 Dec 2026 09:59:00 GMT',
          },
        })
      );
    vi.stubGlobal('fetch', fetchMock);

    const futureRes = await checkDomain('example.com');
    expect(futureRes).toEqual({
      ok: false,
      code: 'RATE_LIMITED',
      retryAfterSec: 75,
      error: '请求过于频繁，请 75 秒后重试',
    });

    const pastRes = await checkDomain('example.com');
    expect(pastRes).toEqual({
      ok: false,
      code: 'RATE_LIMITED',
      retryAfterSec: 1,
      error: '请求过于频繁，请 1 秒后重试',
    });
  });

  it('handles 403 and 500 non-JSON responses', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('Forbidden', { status: 403, headers: { 'content-type': 'text/html' } }))
      .mockResolvedValueOnce(new Response('Bad Gateway', { status: 500, headers: { 'content-type': 'text/plain' } }));
    vi.stubGlobal('fetch', fetchMock);

    expect(await checkDomain('example.com')).toEqual({
      ok: false,
      code: 'FORBIDDEN',
      error: '请求被拦截，请从本站页面发起检测',
    });

    expect(await checkDomain('example.com')).toEqual({
      ok: false,
      code: 'INTERNAL_ERROR',
      error: '探测服务返回异常状态（HTTP 500）',
    });
  });

  it('handles AbortError and generic network failures', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new DOMException('The operation was aborted.', 'AbortError'))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'));
    vi.stubGlobal('fetch', fetchMock);

    expect(await checkDomain('example.com')).toEqual({
      ok: false,
      code: 'TIMEOUT',
      error: '扫描已取消',
    });

    expect(await checkDomain('example.com')).toEqual({
      ok: false,
      code: 'INTERNAL_ERROR',
      error: '网络请求失败：Failed to fetch',
    });
  });
});

describe('report formatting helpers', () => {
  it('formats checkedAt for valid and invalid ISO timestamps', () => {
    const formatted = formatCheckedAt('2026-12-04T08:30:00.000Z');
    expect(formatted).toMatch(/^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}$/);
    expect(formatCheckedAt('not-a-date')).toBe('未知');
  });

  it('describes keyExchangeStatus and keyExchangeType across handshake kinds', () => {
    const hybrid = makeProbeResult();
    expect(keyExchangeStatus(hybrid)).toBe('已协商后量子密钥交换');
    expect(keyExchangeType(hybrid)).toBe('经典 + 后量子混合');

    const purePq = makeProbeResult({
      keyExchange: {
        name: 'MLKEM768',
        type: 'KEM',
        size: 1184,
        isPostQuantum: true,
        isHybrid: false,
        summary: 'Pure PQC',
      },
    });
    expect(keyExchangeStatus(purePq)).toBe('已协商后量子密钥交换');
    expect(keyExchangeType(purePq)).toBe('后量子');

    const classical = makeProbeResult({
      keyExchange: {
        name: 'X25519',
        type: 'ECDH',
        size: 253,
        isPostQuantum: false,
        isHybrid: false,
        summary: 'Classical',
      },
    });
    expect(keyExchangeStatus(classical)).toBe('本次使用经典密钥交换');
    expect(keyExchangeType(classical)).toBe('经典');

    const unknown = makeProbeResult({
      keyExchange: {
        name: 'Unknown',
        type: 'Unknown',
        size: null,
        isPostQuantum: false,
        isHybrid: false,
        summary: 'Unknown',
      },
    });
    expect(keyExchangeStatus(unknown)).toBe('密钥交换组未知');
    expect(keyExchangeType(unknown)).toBe('未知');
  });

  it('formats certificateValidity and certificateStatus', () => {
    const base = makeProbeResult();
    expect(certificateStatus(base)).toBe('通过');
    expect(certificateValidity(base)).toBe('剩余 90 天');

    expect(
      certificateValidity(
        makeProbeResult({
          chain: [{ ...base.chain[0], daysRemaining: 0 }],
        })
      )
    ).toBe('不足 1 天');

    expect(
      certificateValidity(
        makeProbeResult({
          chain: [{ ...base.chain[0], daysRemaining: -12 }],
        })
      )
    ).toBe('已过期 12 天');

    expect(certificateValidity(makeProbeResult({ chain: [] }))).toBe('未知');
    expect(certificateStatus(makeProbeResult({ authorized: false }))).toBe('未通过');
  });

  it('builds shareResultCaption and shareResultUrl for single and battle reports', () => {
    vi.stubGlobal('window', {
      location: {
        origin: 'https://pqc.yanqing.li',
        pathname: '/',
      },
    });

    const okResult = makeProbeResult();
    expect(shareResultCaption(okResult)).toBe(
      'example.com · 已协商后量子密钥交换（TLSv1.3 / X25519MLKEM768）'
    );

    const unauthResult = makeProbeResult({ authorized: false });
    expect(shareResultCaption(unauthResult)).toBe(
      'example.com · 已协商后量子密钥交换（TLSv1.3 / X25519MLKEM768）。证书校验未通过'
    );

    expect(shareResultUrl(['example.com'])).toBe('https://pqc.yanqing.li/?domain=example.com');
    expect(shareResultUrl(['example.com'], 'chain')).toBe(
      'https://pqc.yanqing.li/?domain=example.com&tab=chain'
    );
    expect(shareResultUrl(['cloudflare.com', 'github.com'])).toBe(
      'https://pqc.yanqing.li/?pk=cloudflare.com%2Cgithub.com'
    );
  });
});
