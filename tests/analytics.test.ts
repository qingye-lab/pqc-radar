import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getAnalyticsConfig,
  isPublicHostname,
  isTrackingAllowed,
  resetAnalyticsStateForTest,
  sanitizeEventProps,
  sanitizeTrackedUrl,
  track,
  trackPageView,
} from '../src/lib/analytics';

afterEach(() => {
  resetAnalyticsStateForTest();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('analytics privacy & gating', () => {
  it('blocks localhost, loopback, and private hostnames while allowing public domains', () => {
    expect(isPublicHostname('pqc.yanqing.li')).toBe(true);
    expect(isPublicHostname('pqc-radar.vercel.app')).toBe(true);
    for (const host of [
      '',
      'localhost',
      '127.0.0.1',
      '::1',
      '0.0.0.0',
      'dev.local',
      '10.0.0.1',
      '192.168.1.5',
      '172.16.0.1',
    ]) {
      expect(isPublicHostname(host)).toBe(false);
    }
  });

  it('respects websiteId, allowedDomains, DNT, GPC, webdriver, offline, and opt-out', () => {
    const base = {
      websiteId: '11111111-2222-3333-4444-555555555555',
      hostname: 'pqc.yanqing.li',
      allowedDomains: [] as string[],
      doNotTrack: null,
      globalPrivacyControl: false,
      webdriver: false,
      onLine: true,
      optedOut: false,
    };

    expect(isTrackingAllowed(base)).toBe(true);
    expect(isTrackingAllowed({ ...base, websiteId: '' })).toBe(false);
    expect(isTrackingAllowed({ ...base, hostname: 'localhost' })).toBe(false);
    expect(isTrackingAllowed({ ...base, allowedDomains: ['other.yanqing.li'] })).toBe(false);
    expect(isTrackingAllowed({ ...base, allowedDomains: ['pqc.yanqing.li'] })).toBe(true);
    expect(isTrackingAllowed({ ...base, doNotTrack: '1' })).toBe(false);
    expect(isTrackingAllowed({ ...base, doNotTrack: 'yes' })).toBe(false);
    expect(isTrackingAllowed({ ...base, globalPrivacyControl: true })).toBe(false);
    expect(isTrackingAllowed({ ...base, webdriver: true })).toBe(false);
    expect(isTrackingAllowed({ ...base, onLine: false })).toBe(false);
    expect(isTrackingAllowed({ ...base, optedOut: true })).toBe(false);
  });

  it('sanitizes tracked URLs by stripping arbitrary domain inputs while keeping UTMs and battle mode', () => {
    expect(
      sanitizeTrackedUrl(
        'https://pqc.yanqing.li/?domain=secret.corp&tab=chain&utm_source=blog&utm_medium=post&token=xyz#top'
      )
    ).toBe('/?utm_source=blog&utm_medium=post');

    expect(
      sanitizeTrackedUrl('https://pqc.yanqing.li/?pk=cloudflare.com,github.com&utm_campaign=launch')
    ).toBe('/?mode=battle&utm_campaign=launch');

    expect(sanitizeTrackedUrl('https://pqc.yanqing.li/?domain=cloudflare.com')).toBe('/');
  });

  it('filters event properties strictly against the allowlist', () => {
    expect(
      sanitizeEventProps({
        source: 'form',
        outcome: 'ok',
        grade: 'S',
        is_pqc: true,
        pqc_count: 1.6,
        total: 12.6,
        completed: 5,
        domain: 'should-be-stripped.example',
        secret: 'nope',
      })
    ).toEqual({
      source: 'form',
      outcome: 'ok',
      grade: 'S',
      is_pqc: true,
      pqc_count: 2,
    });
  });

  it('resolves built-in pqc.yanqing.li defaults, opt-out disable, and self-hoster overrides', () => {
    expect(getAnalyticsConfig({})).toEqual({
      websiteId: '4f0f35e4-9916-460d-9544-8a70419b62d1',
      endpoint: 'https://analytics.xflux.cc/api/send',
      allowedDomains: ['pqc.yanqing.li'],
    });

    expect(getAnalyticsConfig({ VITE_UMAMI_WEBSITE_ID: '' })).toEqual({
      websiteId: '',
      endpoint: 'https://analytics.xflux.cc/api/send',
      allowedDomains: [],
    });

    expect(getAnalyticsConfig({ VITE_UMAMI_WEBSITE_ID: 'custom-site-id' })).toEqual({
      websiteId: 'custom-site-id',
      endpoint: 'https://analytics.xflux.cc/api/send',
      allowedDomains: [],
    });

    expect(
      getAnalyticsConfig({
        VITE_UMAMI_WEBSITE_ID: 'abc',
        VITE_UMAMI_ENDPOINT: '/_u/api/send',
        VITE_UMAMI_DOMAINS: 'pqc.yanqing.li, pqc.xflux.cc',
      })
    ).toEqual({
      websiteId: 'abc',
      endpoint: '/_u/api/send',
      allowedDomains: ['pqc.yanqing.li', 'pqc.xflux.cc'],
    });
  });

  it('disables tracking for empty VITE_UMAMI_WEBSITE_ID and allows public domains for custom websiteId', () => {
    const cleanBrowser = {
      doNotTrack: null,
      globalPrivacyControl: false,
      webdriver: false,
      onLine: true,
      optedOut: false,
    };

    vi.stubEnv('VITE_UMAMI_WEBSITE_ID', '');
    expect(isTrackingAllowed({ ...cleanBrowser, hostname: 'pqc.yanqing.li' })).toBe(false);

    vi.stubEnv('VITE_UMAMI_WEBSITE_ID', 'custom-site-id');
    expect(isTrackingAllowed({ ...cleanBrowser, hostname: 'selfhosted.example.com' })).toBe(true);
    expect(isTrackingAllowed({ ...cleanBrowser, hostname: 'localhost' })).toBe(false);
    expect(isTrackingAllowed({ ...cleanBrowser, hostname: '192.168.1.10' })).toBe(false);
  });
});

describe('analytics dispatch & anti-flood', () => {
  it('sends Umami payloads, persists x-umami-cache, deduplicates pageviews, and caps event bursts', async () => {
    vi.stubEnv('VITE_UMAMI_WEBSITE_ID', 'site-uuid-123');
    vi.stubEnv('VITE_UMAMI_ORIGIN', 'https://analytics.xflux.cc');

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      text: async () => JSON.stringify({ cache: 'cache-tok-999' }),
    });
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('window', {
      location: {
        href: 'https://pqc.yanqing.li/?domain=cloudflare.com&utm_source=yanqing_li',
        origin: 'https://pqc.yanqing.li',
        hostname: 'pqc.yanqing.li',
      },
    });
    vi.stubGlobal('navigator', {
      language: 'zh-CN',
      onLine: true,
      webdriver: false,
      doNotTrack: null,
    });
    vi.stubGlobal('document', {
      title: '量子锁 · 网站后量子加密检测',
      referrer: 'https://yanqing.li/articles/pqc?ref=secret',
    });
    vi.stubGlobal('screen', { width: 1440, height: 900 });

    trackPageView(undefined, { mode: 'single', theme: 'light' });
    // Immediate duplicate pageview to same URL is suppressed
    trackPageView(undefined, { mode: 'single', theme: 'light' });

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 0));

    const [endpoint1, init1] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(endpoint1).toBe('https://analytics.xflux.cc/api/send');
    const body1 = JSON.parse(String(init1.body)) as {
      type: string;
      payload: Record<string, unknown>;
    };
    expect(body1.type).toBe('event');
    expect(body1.payload.website).toBe('site-uuid-123');
    expect(body1.payload.hostname).toBe('pqc.yanqing.li');
    expect(body1.payload.url).toBe('/?utm_source=yanqing_li');
    expect(body1.payload.referrer).toBe('https://yanqing.li/articles/pqc');
    expect(body1.payload.data).toEqual({ mode: 'single', theme: 'light' });

    // Second event should forward x-umami-cache
    track('outbound_click', { target: 'yanqing_li', placement: 'footer' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [, init2] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect((init2.headers as Record<string, string>)['x-umami-cache']).toBe('cache-tok-999');

    // Burst beyond 60 events / minute is silently capped
    for (let i = 0; i < 80; i += 1) {
      track('detail_tab', { tab: 'diagnosis' });
    }
    expect(fetchMock).toHaveBeenCalledTimes(60);
  });
});
