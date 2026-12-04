import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  detectBrowserLocale,
  localizeProbeError,
  MESSAGES,
  resolveInitialLocale,
  syncDocumentLocale,
} from '../src/lib/i18n';
import {
  certificateStatus,
  certificateValidity,
  formatCheckedAt,
  keyExchangeStatus,
  keyExchangeType,
  shareResultCaption,
} from '../src/lib/report';
import {
  htmlLangFor,
  LOCALE_STORAGE_KEY,
  matchBrowserLocale,
  normalizeLocale,
} from '../src/shared/locale';
import { getPresetDomains, getQingyeTools, getUpgradeSnippets } from '../src/shared/presets';
import type { CertInfo, ProbeError, ProbeResult } from '../src/shared/types';
import { chromeCaGate, compareBattle, evaluateVerdict, localizeVerdict, type VerdictInput } from '../src/shared/verdict';

function makeCert(overrides?: Partial<CertInfo>): CertInfo {
  return {
    role: 'leaf',
    subjectCN: 'example.com',
    subjectO: 'Example Inc.',
    issuerCN: 'WE1',
    issuerO: 'Google Trust Services',
    validFrom: '2026-01-01T00:00:00.000Z',
    validTo: '2027-01-01T00:00:00.000Z',
    daysRemaining: 90,
    publicKeyType: 'ECDSA',
    publicKeyDetail: 'ECDSA P-384',
    keyBits: 384,
    sanCount: 2,
    sanList: ['example.com', '*.example.com'],
    fingerprint256: 'AA:BB:CC',
    ...overrides,
  };
}

function makeInput(overrides?: Partial<VerdictInput>): VerdictInput {
  return {
    domain: 'example.com',
    protocol: 'TLSv1.3',
    keyExchange: {
      name: 'X25519MLKEM768',
      type: 'TLSGroup',
      size: null,
      isPostQuantum: true,
      isHybrid: true,
      summary: '后量子混合密钥交换',
    },
    cipher: {
      name: 'TLS_AES_256_GCM_SHA384',
      standardName: 'TLS_AES_256_GCM_SHA384',
      version: 'TLSv1.3',
    },
    alpn: 'h2',
    authorized: true,
    authorizationError: null,
    chain: [makeCert(), makeCert({ role: 'root', subjectCN: 'Example Root', fingerprint256: 'DD:EE:FF' })],
    ...overrides,
  };
}

function makeProbeResult(overrides?: Partial<ProbeResult>): ProbeResult {
  const input = makeInput();
  const checkedAt = '2026-12-04T08:30:00.000Z';
  return {
    ok: true,
    domain: 'example.com',
    displayDomain: 'example.com',
    resolvedIp: '93.184.216.34',
    protocol: input.protocol,
    keyExchange: input.keyExchange,
    cipher: input.cipher,
    alpn: input.alpn,
    authorized: input.authorized,
    authorizationError: input.authorizationError,
    latencyMs: 42,
    chain: input.chain,
    inferredEdge: null,
    verdict: evaluateVerdict(input, Date.parse(checkedAt), 'zh'),
    checkedAt,
    cached: false,
    ...overrides,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('locale normalization and browser language matching', () => {
  it('normalizes Chinese and English BCP-47 tags and rejects unsupported tags', () => {
    for (const tag of ['zh', 'zh-CN', 'zh-SG', 'zh-TW', 'zh-HK', 'zh_Hans', 'ZH-HANT-TW']) {
      expect(normalizeLocale(tag)).toBe('zh');
    }
    for (const tag of ['en', 'en-US', 'en-GB', 'en_AU', 'EN']) {
      expect(normalizeLocale(tag)).toBe('en');
    }
    for (const tag of ['', '   ', 'fr-FR', 'ja-JP', 'de', null, undefined]) {
      expect(normalizeLocale(tag)).toBeNull();
    }
    expect(htmlLangFor('zh')).toBe('zh-CN');
    expect(htmlLangFor('en')).toBe('en');
  });

  it('matches browser preferences in priority order with international fallback to English', () => {
    expect(matchBrowserLocale(['zh-CN', 'en-US'], 'en-US')).toBe('zh');
    expect(matchBrowserLocale(['zh-TW', 'en'], 'zh-TW')).toBe('zh');
    expect(matchBrowserLocale(['en-US', 'zh-CN'], 'zh-CN')).toBe('en');
    expect(matchBrowserLocale(['ja-JP', 'zh-CN'], 'ja-JP')).toBe('zh');
    expect(matchBrowserLocale(['ja-JP', 'fr-FR'], 'ja-JP')).toBe('en');
    expect(matchBrowserLocale([], 'zh-HK')).toBe('zh');
    expect(matchBrowserLocale([], 'en-GB')).toBe('en');
    expect(matchBrowserLocale([], 'de-DE')).toBe('en');
    expect(matchBrowserLocale(undefined, undefined)).toBe('en');
  });

  it('resolves initial locale with priority: ?lang > localStorage > browser language', () => {
    const storage = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, v),
    });
    vi.stubGlobal('navigator', { languages: ['en-US'], language: 'en-US' });
    vi.stubGlobal('window', { location: { search: '' } });

    expect(detectBrowserLocale()).toBe('en');
    expect(resolveInitialLocale()).toBe('en');

    // Stored preference overrides browser language
    storage.set(LOCALE_STORAGE_KEY, 'zh');
    expect(resolveInitialLocale()).toBe('zh');

    // Explicit ?lang= overrides stored preference
    vi.stubGlobal('window', { location: { search: '?domain=cloudflare.com&lang=en' } });
    expect(resolveInitialLocale()).toBe('en');

    // Invalid ?lang= falls back to stored preference
    vi.stubGlobal('window', { location: { search: '?lang=fr' } });
    expect(resolveInitialLocale()).toBe('zh');
  });

  it('syncs document lang, title, and description metadata', () => {
    let description = '';
    const mockDoc = {
      documentElement: { lang: 'zh-CN' },
      title: '',
      querySelector: (selector: string) =>
        selector === 'meta[name="description"]'
          ? { setAttribute: (_attr: string, val: string) => { description = val; } }
          : null,
    };
    vi.stubGlobal('document', mockDoc);

    syncDocumentLocale('en');
    expect(mockDoc.documentElement.lang).toBe('en');
    expect(mockDoc.title).toBe(MESSAGES.en.meta.title);
    expect(description).toBe(MESSAGES.en.meta.description);

    syncDocumentLocale('zh');
    expect(mockDoc.documentElement.lang).toBe('zh-CN');
    expect(mockDoc.title).toBe(MESSAGES.zh.meta.title);
    expect(description).toBe(MESSAGES.zh.meta.description);
  });
});

describe('localized verdict, report helpers, presets, and errors', () => {
  it('evaluates and localizes verdicts cleanly in English with identical score math', () => {
    const probe = makeProbeResult();
    const enVerdict = localizeVerdict(probe, 'en');

    expect(enVerdict.grade).toBe(probe.verdict.grade);
    expect(enVerdict.score).toBe(probe.verdict.score);
    expect(enVerdict.rawScore).toBe(probe.verdict.rawScore);
    expect(enVerdict.scoringVersion).toBe(probe.verdict.scoringVersion);
    expect(enVerdict.badgeText).toBe('Standard Hybrid Verified');
    expect(enVerdict.scoreBreakdown.every((item) => !/[\u4e00-\u9fff]/.test(
      `${item.label} ${item.observed} ${item.reason} ${item.fix ?? ''}`
    ))).toBe(true);

    // Chrome CA gate labels
    const caPass = enVerdict.scoreBreakdown.find((i) => i.id === 'chrome_ca')!;
    expect(chromeCaGate(caPass, 'en')).toBe('Pass');

    const incomplete = evaluateVerdict(makeInput({ chain: [makeCert()] }), Date.parse(probe.checkedAt), 'en');
    const caIncomplete = incomplete.scoreBreakdown.find((i) => i.id === 'chrome_ca')!;
    expect(chromeCaGate(caIncomplete, 'en')).toBe('Check');
    expect(incomplete.scoreBreakdown.every((item) => !/[\u4e00-\u9fff]/.test(
      `${item.label} ${item.observed} ${item.reason} ${item.fix ?? ''}`
    ))).toBe(true);
  });

  it('localizes battle comparison headlines in English', () => {
    const left = makeProbeResult({ displayDomain: 'cloudflare.com', domain: 'cloudflare.com' });
    const rightInput = makeInput({
      domain: 'github.com',
      keyExchange: {
        name: 'X25519',
        type: 'ECDH',
        size: 253,
        isPostQuantum: false,
        isHybrid: false,
        summary: 'Classical',
      },
    });
    const right = makeProbeResult({
      domain: 'github.com',
      displayDomain: 'github.com',
      keyExchange: rightInput.keyExchange,
      verdict: evaluateVerdict(rightInput, Date.parse(left.checkedAt), 'zh'),
    });

    const battle = compareBattle(left, right, 'en');
    expect(battle.winner).toBe('left');
    expect(battle.headline).toBe('cloudflare.com scored higher');
    expect(battle.subline).toContain('100');
    expect(battle.subline).toContain('88');
    expect(battle.headline).not.toMatch(/[\u4e00-\u9fff]/);
  });

  it('formats report helpers and presets cleanly in English', () => {
    const probe = makeProbeResult();
    expect(formatCheckedAt(probe.checkedAt, 'en')).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    expect(formatCheckedAt('invalid', 'en')).toBe('Unknown');
    expect(keyExchangeStatus(probe, 'en')).toBe('Post-quantum key exchange active');
    expect(keyExchangeType(probe, 'en')).toBe('Hybrid (Classical + PQ)');
    expect(certificateStatus(probe, 'en')).toBe('Valid');
    expect(certificateValidity(probe, 'en')).toBe('90d left');
    expect(shareResultCaption(probe, 'en')).toBe(
      'example.com · Post-quantum key exchange active (TLSv1.3 / X25519MLKEM768)'
    );

    const presetsEn = getPresetDomains('en');
    expect(presetsEn.find((d) => d.domain === 'qq.com')?.label).toBe('QQ');
    expect(presetsEn.find((d) => d.domain === 'baidu.com')?.label).toBe('Baidu');
    expect(getUpgradeSnippets('en').every((s) => !/[\u4e00-\u9fff]/.test(s.summary + s.steps.join('')))).toBe(true);
    expect(getQingyeTools('en').every((tool) => !/[\u4e00-\u9fff]/.test(tool.title))).toBe(true);
  });

  it('localizes structured ProbeError payloads into English while keeping Chinese intact', () => {
    const cases: Array<[ProbeError, RegExp]> = [
      [{ ok: false, code: 'RATE_LIMITED', retryAfterSec: 12, error: '请求过于频繁，请 12 秒后重试' }, /12s/],
      [{ ok: false, code: 'RATE_LIMITED', retryAfterSec: 20, error: '该域名刚刚已重新探测，请 20 秒后再试' }, /just rechecked.*20s/i],
      [{ ok: false, code: 'INVALID_DOMAIN', error: '出于 SSRF 防护策略，禁止探测本地或内网域名' }, /SSRF/],
      [{ ok: false, code: 'DNS_ERROR', domain: 'bad.example', error: '无法解析域名 bad.example 的 DNS 记录' }, /DNS.*bad\.example/],
      [{ ok: false, code: 'TIMEOUT', domain: 'slow.example', error: '连接 slow.example:443 超时（5 秒内未完成 TLS 握手）' }, /slow\.example:443.*5s/],
      [{ ok: false, code: 'TLS_ERROR', domain: 'closed.example', error: 'closed.example 拒绝了 443 端口连接' }, /refused.*443/i],
      [{ ok: false, code: 'FORBIDDEN', error: '请求被安全策略拦截' }, /blocked/i],
      [{ ok: false, code: 'INTERNAL_ERROR', error: '探测服务返回异常状态（HTTP 502）' }, /HTTP 502/],
    ];

    for (const [err, pattern] of cases) {
      expect(localizeProbeError(err, 'zh')).toBe(err.error);
      const en = localizeProbeError(err, 'en');
      expect(en).toMatch(pattern);
      expect(en).not.toMatch(/[\u4e00-\u9fff]/);
    }
  });
});
