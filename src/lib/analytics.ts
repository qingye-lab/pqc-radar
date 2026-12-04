import type { Grade } from '../shared/types';

const DEFAULT_PROD_HOST = 'pqc.yanqing.li';
const DEFAULT_UMAMI_ORIGIN = 'https://analytics.xflux.cc';
const DEFAULT_UMAMI_WEBSITE_ID = '4f0f35e4-9916-460d-9544-8a70419b62d1';
const OPT_OUT_KEY = 'pqc-radar:analytics';
const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign'] as const;
const MAX_EVENTS_PER_MINUTE = 60;
const EVENT_WINDOW_MS = 60_000;
const PAGEVIEW_DEDUPE_MS = 2_000;

const ALLOWED_KEYS = new Set([
  'source',
  'outcome',
  'grade',
  'is_pqc',
  'cached',
  'error_code',
  'pqc_count',
  'action',
  'kind',
  'orientation',
  'content',
  'surface',
  'tab',
  'value',
  'theme',
  'locale',
  'target',
  'placement',
  'mode',
]);

export type OutboundTarget =
  | 'yanqing_li'
  | 'tools_yanqing_li'
  | 'tools_pqc'
  | 'tools_cert'
  | 'tools_password'
  | 'tranco';

export interface PageViewProps {
  readonly mode?: 'single' | 'battle';
  readonly theme?: 'light' | 'dark';
}

export interface EventMap {
  readonly probe_scan: {
    readonly source: 'form' | 'quick' | 'leaderboard' | 'rescan' | 'suggested' | 'deep_link';
    readonly outcome: 'ok' | 'error' | 'rate_limited';
    readonly grade?: Grade;
    readonly is_pqc?: boolean;
    readonly cached?: boolean;
    readonly error_code?: string;
  };
  readonly battle_run: {
    readonly source: 'form' | 'preset' | 'result_cta' | 'deep_link';
    readonly outcome: 'ok' | 'error' | 'rate_limited';
    readonly pqc_count?: number;
    readonly error_code?: string;
  };
  readonly poster_action: {
    readonly action: 'open' | 'download' | 'copy_image' | 'share' | 'copy_link' | 'copy_caption';
    readonly kind: 'single' | 'battle';
    readonly orientation?: 'portrait' | 'landscape';
    readonly content?: 'summary' | 'detailed';
  };
  readonly share_link: {
    readonly surface: 'result' | 'battle';
  };
  readonly detail_tab: {
    readonly tab: 'diagnosis' | 'chain' | 'upgrade' | 'close';
  };
  readonly leaderboard_interact: {
    readonly action: 'switch_section' | 'filter';
    readonly value: string;
  };
  readonly theme_change: {
    readonly theme: 'light' | 'dark';
  };
  readonly locale_change: {
    readonly locale: 'zh' | 'en';
  };
  readonly outbound_click: {
    readonly target: OutboundTarget;
    readonly placement: 'header' | 'footer' | 'leaderboard';
  };
}

export type EventName = keyof EventMap;

export interface AnalyticsConfig {
  readonly websiteId: string;
  readonly endpoint: string;
  readonly allowedDomains: readonly string[];
}

export interface TrackingEnv {
  readonly websiteId?: string | undefined;
  readonly hostname?: string | undefined;
  readonly allowedDomains?: readonly string[] | undefined;
  readonly doNotTrack?: string | null | undefined;
  readonly globalPrivacyControl?: boolean | null | undefined;
  readonly webdriver?: boolean | undefined;
  readonly onLine?: boolean | undefined;
  readonly optedOut?: boolean | undefined;
}

let cacheToken: string | null = null;
let recentEventTimestamps: number[] = [];
let lastPageView: { url: string; at: number } | null = null;

function clean(value: string, max: number): string {
  return value.replace(/[\r\n\t]+/g, ' ').trim().slice(0, max);
}

function parseAllowedDomains(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
}

export function getAnalyticsConfig(
  env: Record<string, string | undefined> = import.meta.env as Record<string, string | undefined>
): AnalyticsConfig {
  const hasExplicitWebsiteId = env.VITE_UMAMI_WEBSITE_ID !== undefined;
  const websiteId = (hasExplicitWebsiteId ? env.VITE_UMAMI_WEBSITE_ID! : DEFAULT_UMAMI_WEBSITE_ID).trim();
  const origin = (env.VITE_UMAMI_ORIGIN || DEFAULT_UMAMI_ORIGIN).trim().replace(/\/+$/, '');
  const explicitEndpoint = (env.VITE_UMAMI_ENDPOINT || '').trim();
  const endpoint = explicitEndpoint || `${origin}/api/send`;
  const parsedDomains = parseAllowedDomains(env.VITE_UMAMI_DOMAINS);
  const allowedDomains =
    parsedDomains.length > 0
      ? parsedDomains
      : hasExplicitWebsiteId && websiteId !== DEFAULT_UMAMI_WEBSITE_ID
        ? []
        : [DEFAULT_PROD_HOST];
  return { websiteId, endpoint, allowedDomains };
}

export function isPublicHostname(hostname: string): boolean {
  const host = hostname.trim().toLowerCase();
  if (!host) return false;
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '[::1]' ||
    host === '0.0.0.0' ||
    host.endsWith('.local') ||
    host.endsWith('.localhost') ||
    host.endsWith('.internal')
  ) {
    return false;
  }
  if (/^(10\.|127\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(host)) {
    return false;
  }
  return host.includes('.');
}

export function isAnalyticsOptedOut(): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    const raw = localStorage.getItem(OPT_OUT_KEY);
    return raw === 'off' || raw === '"off"';
  } catch {
    return false;
  }
}

export function setAnalyticsOptOut(off: boolean): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(OPT_OUT_KEY, JSON.stringify(off ? 'off' : 'on'));
    }
  } catch {
    // Ignore storage errors
  }
}

export function isTrackingAllowed(env?: TrackingEnv): boolean {
  const config = getAnalyticsConfig();
  const websiteId = (env?.websiteId ?? config.websiteId).trim();
  if (!websiteId) return false;

  const w =
    typeof window !== 'undefined' ? (window as Window & { doNotTrack?: string | null }) : null;
  const n =
    typeof navigator !== 'undefined'
      ? (navigator as Navigator & { globalPrivacyControl?: boolean; webdriver?: boolean })
      : null;

  const hostname = (env?.hostname ?? w?.location.hostname ?? '').trim().toLowerCase();
  const allowedDomains = env?.allowedDomains ?? config.allowedDomains;
  const hostAllowed =
    allowedDomains.length > 0 ? allowedDomains.includes(hostname) : isPublicHostname(hostname);
  if (!hostAllowed) return false;

  const dnt = env?.doNotTrack !== undefined ? env.doNotTrack : (n?.doNotTrack ?? w?.doNotTrack);
  const gpc = env?.globalPrivacyControl ?? n?.globalPrivacyControl;
  const webdriver = env?.webdriver ?? n?.webdriver;
  const onLine = env?.onLine ?? n?.onLine;
  const optedOut = env?.optedOut ?? isAnalyticsOptedOut();

  return (
    dnt !== '1' &&
    dnt !== 'yes' &&
    gpc !== true &&
    webdriver !== true &&
    onLine !== false &&
    optedOut !== true
  );
}

export function sanitizeTrackedUrl(rawUrl: string): string | null {
  try {
    const base = typeof window !== 'undefined' ? window.location.origin : 'https://pqc.yanqing.li';
    const parsed = new URL(rawUrl, base);
    const pathname = parsed.pathname || '/';
    const query = new URLSearchParams();
    if (parsed.searchParams.has('pk')) {
      query.set('mode', 'battle');
    }
    for (const key of UTM_KEYS) {
      const val = clean(parsed.searchParams.get(key) ?? '', 64);
      if (val) query.set(key, val);
    }
    const qs = query.toString();
    return qs ? `${pathname}?${qs}` : pathname;
  } catch {
    return null;
  }
}

export function sanitizeEventProps(
  props: Record<string, unknown>
): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(props)) {
    if (!ALLOWED_KEYS.has(key)) continue;
    if (typeof value === 'string') {
      const cleaned = clean(value, 48);
      if (cleaned) out[key] = cleaned;
    } else if (typeof value === 'number' && Number.isFinite(value)) {
      out[key] = Math.round(value);
    } else if (typeof value === 'boolean') {
      out[key] = value;
    }
  }
  return out;
}

function consumeClientAnalyticsQuota(now: number): boolean {
  const cutoff = now - EVENT_WINDOW_MS;
  recentEventTimestamps = recentEventTimestamps.filter((ts) => ts > cutoff);
  if (recentEventTimestamps.length >= MAX_EVENTS_PER_MINUTE) {
    return false;
  }
  recentEventTimestamps.push(now);
  return true;
}

function isValidCacheToken(token: string): boolean {
  return token.length > 0 && token.length < 512 && !/^\s*</.test(token) && !/[\r\n]/.test(token);
}

function sanitizeReferrer(rawReferrer: string, currentHost: string): string {
  if (!rawReferrer) return '';
  try {
    const ref = new URL(rawReferrer);
    if (!/^https?:$/.test(ref.protocol)) return '';
    if (ref.hostname.toLowerCase() === currentHost.toLowerCase()) {
      const path = sanitizeTrackedUrl(rawReferrer);
      return path ? `${ref.origin}${path}` : '';
    }
    return `${ref.origin}${ref.pathname || '/'}`;
  } catch {
    return '';
  }
}

function dispatch(
  rawUrl: string | undefined,
  name: EventName | undefined,
  rawProps: Record<string, unknown> | undefined
): void {
  try {
    if (!isTrackingAllowed()) return;
    const config = getAnalyticsConfig();
    const now = Date.now();

    const url = sanitizeTrackedUrl(
      rawUrl ?? (typeof window !== 'undefined' ? window.location.href : '/')
    );
    if (!url) return;

    if (!name && lastPageView && lastPageView.url === url && now - lastPageView.at < PAGEVIEW_DEDUPE_MS) {
      return;
    }

    if (!consumeClientAnalyticsQuota(now)) return;
    if (!name) {
      lastPageView = { url, at: now };
    }

    const hostname = typeof window !== 'undefined' ? window.location.hostname.toLowerCase() : '';
    const data = rawProps ? sanitizeEventProps(rawProps) : undefined;
    const referrer =
      typeof document !== 'undefined' ? sanitizeReferrer(document.referrer, hostname) : '';

    const body = JSON.stringify({
      type: 'event',
      payload: {
        website: config.websiteId,
        hostname,
        language: typeof navigator !== 'undefined' ? navigator.language || '' : '',
        screen: typeof screen !== 'undefined' ? `${screen.width}x${screen.height}` : '',
        title: typeof document !== 'undefined' ? clean(document.title, 120) : '',
        url,
        referrer,
        ...(name ? { name } : {}),
        ...(data && Object.keys(data).length > 0 ? { data } : {}),
      },
    });

    if (typeof fetch === 'function') {
      void fetch(config.endpoint, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(cacheToken ? { 'x-umami-cache': cacheToken } : {}),
        },
        body,
        keepalive: true,
        credentials: 'omit',
      })
        .then(async (res) => {
          const text = res.ok ? await res.text() : '';
          if (!text) return;
          try {
            const parsed = JSON.parse(text) as { cache?: unknown } | string;
            const tok =
              typeof parsed === 'string'
                ? parsed
                : typeof parsed?.cache === 'string'
                  ? parsed.cache
                  : '';
            if (isValidCacheToken(tok)) cacheToken = tok;
          } catch {
            if (isValidCacheToken(text)) cacheToken = text;
          }
        })
        .catch(() => {});
    } else if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      navigator.sendBeacon(config.endpoint, new Blob([body], { type: 'application/json' }));
    }
  } catch {
    // Analytics must never throw into UI flows
  }
}

export function trackPageView(rawUrl?: string, props?: PageViewProps): void {
  dispatch(rawUrl, undefined, props as Record<string, unknown> | undefined);
}

export function track<K extends EventName>(name: K, props: EventMap[K]): void {
  dispatch(undefined, name, props as unknown as Record<string, unknown>);
}

export function resetAnalyticsStateForTest(): void {
  cacheToken = null;
  recentEventTimestamps = [];
  lastPageView = null;
}
