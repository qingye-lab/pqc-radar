import { ArrowRight, Globe, Loader2, Moon, Sun, X } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { BattleStage } from './components/BattleStage';
import { LeaderboardPanel, type LeaderboardFilter } from './components/LeaderboardPanel';
import { MythBusterSection } from './components/MythBusterSection';
import type { PosterPayload } from './components/PosterModal';
import { QingyeFooter } from './components/QingyeFooter';
import { ResultStage, ResultStageSkeleton, type DetailTab } from './components/ResultStage';
import { ToastBanner, type ToastState } from './components/Toast';
import { track, trackPageView, type EventMap } from './lib/analytics';
import { checkDomain } from './lib/api';
import { localizeProbeError, useI18n } from './lib/i18n';
import { PERSONAL_SITE_DOMAIN } from './lib/links';
import { rankingDayEnd, rankingDayStart, type LeaderboardResponse } from './shared/leaderboard';
import type { ProbeError, ProbeResult } from './shared/types';

const PosterModal = lazy(() =>
  import('./components/PosterModal').then((m) => ({ default: m.PosterModal }))
);

type AppMode = 'single' | 'battle';
type ThemeMode = 'light' | 'dark';
type ScanError = { kind: 'empty' } | { kind: 'probe'; response: ProbeError };

const DEFAULT_DOMAIN = PERSONAL_SITE_DOMAIN;
const DEFAULT_RIVAL_DOMAIN = DEFAULT_DOMAIN === 'github.com' ? 'cloudflare.com' : 'github.com';
const QUICK_DOMAINS = Array.from(new Set([DEFAULT_DOMAIN, 'github.com', 'qq.com']));

const VALID_TABS = new Set<DetailTab>(['diagnosis', 'chain', 'upgrade']);
const VALID_FILTERS = new Set<LeaderboardFilter>(['all', 'pqc', 'classical']);

function getScrollBehavior(): ScrollBehavior {
  if (
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ) {
    return 'auto';
  }
  return 'smooth';
}

function syncThemeColorMeta(mode: ThemeMode): void {
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', mode === 'dark' ? '#151b16' : '#f5f5ee');
}

function parseTabParam(raw: string | null): DetailTab {
  return raw && VALID_TABS.has(raw as DetailTab) ? (raw as DetailTab) : 'diagnosis';
}

function parseFilterParam(raw: string | null): LeaderboardFilter {
  return raw && VALID_FILTERS.has(raw as LeaderboardFilter) ? (raw as LeaderboardFilter) : 'all';
}

export default function App() {
  const { locale, t, toggleLocale } = useI18n();
  const localeRef = useRef(locale);
  localeRef.current = locale;

  const [theme, setTheme] = useState<ThemeMode>(() =>
    typeof document !== 'undefined' && document.documentElement.getAttribute('data-theme') === 'dark'
      ? 'dark'
      : 'light'
  );
  const [mode, setMode] = useState<AppMode>('single');
  const [domainInput, setDomainInput] = useState(DEFAULT_DOMAIN);
  const [scanning, setScanning] = useState(false);
  const scanRequest = useRef<AbortController | null>(null);
  const [result, setResult] = useState<ProbeResult | null>(null);
  const [error, setError] = useState<ScanError | null>(null);
  const [activeTab, setActiveTab] = useState<DetailTab | null>(() =>
    typeof window !== 'undefined'
      ? parseTabParam(new URLSearchParams(window.location.search).get('tab'))
      : null
  );
  const [leaderboardFilter, setLeaderboardFilter] = useState<LeaderboardFilter>(() =>
    typeof window !== 'undefined'
      ? parseFilterParam(new URLSearchParams(window.location.search).get('filter'))
      : 'all'
  );

  const [battlePair, setBattlePair] = useState<{ left: string; right: string }>({
    left: DEFAULT_DOMAIN,
    right: DEFAULT_RIVAL_DOMAIN,
  });
  const [battleAutoRunKey, setBattleAutoRunKey] = useState(0);
  const [battleSource, setBattleSource] = useState<EventMap['battle_run']['source']>('deep_link');

  const [leaderboard, setLeaderboard] = useState<LeaderboardResponse | null>(null);
  const leaderboardRequest = useRef<AbortController | null>(null);
  const [sessionResults, setSessionResults] = useState<ProbeResult[]>([]);
  const [rankingDay, setRankingDay] = useState(rankingDayStart);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const pageViewTrackedRef = useRef(false);
  const lastSyncedSearchRef = useRef(typeof window !== 'undefined' ? window.location.search : '');

  const [rescanRetryAfter, setRescanRetryAfter] = useState<{ domain: string; seconds: number; at: number } | null>(null);
  const [posterPayload, setPosterPayload] = useState<PosterPayload | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  const toggleTheme = () => {
    const next: ThemeMode = theme === 'light' ? 'dark' : 'light';
    setTheme(next);
    if (next === 'dark') {
      document.documentElement.setAttribute('data-theme', 'dark');
    } else {
      document.documentElement.removeAttribute('data-theme');
    }
    syncThemeColorMeta(next);
    try {
      localStorage.setItem('pqc-radar:theme', next);
    } catch {
      // Ignore
    }
    track('theme_change', { theme: next });
  };

  const showToast = useCallback((message: string, tone: 'ok' | 'info' | 'error' = 'ok') => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast({ id: Date.now(), message, tone });
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2200);
  }, []);

  const updateUrlParams = useCallback((mutate: (params: URLSearchParams) => void) => {
    try {
      const url = new URL(window.location.href);
      mutate(url.searchParams);
      window.history.replaceState(null, '', url.toString());
      lastSyncedSearchRef.current = url.search;
    } catch {
      // Ignore
    }
  }, []);

  const handleSyncSearch = useCallback((search: string) => {
    lastSyncedSearchRef.current = search;
  }, []);

  const refreshLeaderboard = useCallback(async () => {
    leaderboardRequest.current?.abort();
    const controller = new AbortController();
    leaderboardRequest.current = controller;
    try {
      const response = await fetch('/api/leaderboard', { signal: controller.signal });
      if (!response.ok) throw new Error('Leaderboard unavailable');
      const data: LeaderboardResponse = await response.json();
      if (!controller.signal.aborted) setLeaderboard(data);
    } catch {
      if (!controller.signal.aborted) {
        setLeaderboard((previous) => previous ?? { popular: null, ranking: { status: 'unavailable', rows: [] } });
      }
    }
  }, []);

  useEffect(() => {
    void refreshLeaderboard();
    return () => leaderboardRequest.current?.abort();
  }, [refreshLeaderboard]);

  useEffect(() => {
    const delay = Math.max(1000, rankingDayEnd(rankingDay) - Date.now() + 1000);
    const timer = window.setTimeout(() => {
      const nextDay = rankingDayStart();
      setRankingDay(nextDay);
      setSessionResults((results) => results.filter(({ checkedAt }) => Date.parse(checkedAt) >= nextDay));
      void refreshLeaderboard();
    }, delay);
    return () => window.clearTimeout(timer);
  }, [rankingDay, refreshLeaderboard]);

  const rememberResults = useCallback((probes: ProbeResult[]) => {
    setSessionResults((previous) => {
      const byDomain = new Map(previous.map((result) => [result.domain, result]));
      for (const result of probes) {
        const saved = byDomain.get(result.domain);
        if (!saved || Date.parse(saved.checkedAt) <= Date.parse(result.checkedAt)) {
          byDomain.set(result.domain, result);
        }
      }
      return [...byDomain.values()];
    });
    if (probes.some(({ ranked }) => ranked)) void refreshLeaderboard();
  }, [refreshLeaderboard]);

  const cancelScan = useCallback(() => {
    scanRequest.current?.abort();
    scanRequest.current = null;
    setScanning(false);
  }, []);

  const handleScan = useCallback(
    async (
      targetDomain: string,
      options?: {
        forceRefresh?: boolean;
        syncUrl?: boolean;
        record?: boolean;
        source?: EventMap['probe_scan']['source'];
        trackEvent?: boolean;
      }
    ) => {
      const cleaned = targetDomain.trim();
      if (!cleaned) {
        setError({ kind: 'empty' });
        inputRef.current?.focus();
        return;
      }

      scanRequest.current?.abort();
      const controller = new AbortController();
      scanRequest.current = controller;

      setMode('single');
      setDomainInput(cleaned);
      setScanning(true);
      setError(null);

      const response = await checkDomain(cleaned, {
        forceRefresh: options?.forceRefresh,
        signal: controller.signal,
        record: options?.record ?? options?.syncUrl !== false,
      });
      if (controller.signal.aborted) return;

      scanRequest.current = null;
      setScanning(false);

      const shouldTrack = options?.trackEvent !== false;
      const source = options?.source ?? (options?.forceRefresh ? 'rescan' : 'form');

      if (!response.ok) {
        if (shouldTrack) {
          track('probe_scan', {
            source,
            outcome: response.code === 'RATE_LIMITED' ? 'rate_limited' : 'error',
            error_code: response.code,
          });
        }
        if (source === 'rescan' || response.code === 'RATE_LIMITED') {
          showToast(localizeProbeError(response, localeRef.current), 'error');
        }
        if (response.code === 'RATE_LIMITED' && response.retryAfterSec) {
          setRescanRetryAfter({
            domain: (response.domain ?? cleaned).toLowerCase(),
            seconds: response.retryAfterSec,
            at: Date.now(),
          });
        }
        setError({ kind: 'probe', response });
        if (source !== 'rescan') {
          inputRef.current?.focus();
        }
        return;
      }

      if (shouldTrack) {
        track('probe_scan', {
          source,
          outcome: 'ok',
          grade: response.verdict.grade,
          is_pqc: response.keyExchange.isPostQuantum,
          cached: response.cached,
        });
      }

      setRescanRetryAfter((prev) => (prev && prev.domain === response.domain ? null : prev));
      setResult(response);
      rememberResults([response]);

      if (options?.syncUrl !== false) {
        updateUrlParams((params) => {
          params.delete('pk');
          params.set('domain', response.displayDomain);
        });
      }
    },
    [rememberResults, showToast, updateUrlParams]
  );

  // Initial deep-link & popstate sync
  useEffect(() => {
    const syncFromUrl = () => {
      lastSyncedSearchRef.current = window.location.search;
      const params = new URLSearchParams(window.location.search);
      const pkParam = params.get('pk');
      const domainParam = params.get('domain');
      setActiveTab(parseTabParam(params.get('tab')));
      setLeaderboardFilter(parseFilterParam(params.get('filter')));

      if (pkParam && pkParam.includes(',')) {
        const [left, right] = pkParam.split(',').map((s) => s.trim());
        if (left && right) {
          cancelScan();
          setBattlePair({ left, right });
          setBattleSource('deep_link');
          setBattleAutoRunKey((k) => k + 1);
          setMode('battle');
          return;
        }
      }

      void handleScan(domainParam || DEFAULT_DOMAIN, {
        syncUrl: false,
        source: 'deep_link',
        trackEvent: Boolean(domainParam),
      });
    };

    const handlePopState = () => {
      if (window.location.search === lastSyncedSearchRef.current) return;
      syncFromUrl();
    };

    if (!pageViewTrackedRef.current) {
      pageViewTrackedRef.current = true;
      const params = new URLSearchParams(window.location.search);
      const initialMode = params.get('pk')?.includes(',') ? 'battle' : 'single';
      const initialTheme =
        document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
      trackPageView(window.location.href, { mode: initialMode, theme: initialTheme });
    }

    syncFromUrl();

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
      cancelScan();
    };
  }, [cancelScan, handleScan]);

  const switchToSingle = useCallback(() => {
    setMode('single');
    updateUrlParams((params) => {
      params.delete('pk');
      if (result) params.set('domain', result.displayDomain);
      if (activeTab) params.set('tab', activeTab);
    });
    trackPageView(window.location.href, { mode: 'single', theme });
    if (mode === 'battle' && !result) {
      void handleScan(domainInput, { record: false, trackEvent: false });
    }
  }, [activeTab, domainInput, handleScan, mode, result, theme, updateUrlParams]);

  // Power-user "/" shortcut to focus domain input
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      const active = document.activeElement;
      if (
        active instanceof HTMLInputElement ||
        active instanceof HTMLTextAreaElement ||
        (active instanceof HTMLElement && active.isContentEditable) ||
        posterPayload
      ) {
        return;
      }
      e.preventDefault();
      if (mode !== 'single') switchToSingle();
      window.requestAnimationFrame(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      });
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mode, posterPayload, switchToSingle]);

  const handleSwitchMode = (nextMode: AppMode) => {
    if (mode === nextMode) return;
    if (nextMode === 'single') {
      switchToSingle();
      return;
    }
    cancelScan();
    setMode('battle');
    setBattleSource('deep_link');
    if (battleAutoRunKey === 0) setBattleAutoRunKey(1);
    updateUrlParams((params) => {
      params.delete('domain');
      params.delete('tab');
      params.set('pk', `${battlePair.left},${battlePair.right}`);
    });
    trackPageView(window.location.href, { mode: 'battle', theme });
  };

  const handleTabChange = (tab: DetailTab | null) => {
    setActiveTab(tab);
    track('detail_tab', { tab: tab ?? 'close' });
    updateUrlParams((params) => {
      if (tab) params.set('tab', tab);
      else params.delete('tab');
    });
  };

  const handleFilterChange = (nextFilter: LeaderboardFilter) => {
    setLeaderboardFilter(nextFilter);
    track('leaderboard_interact', { action: 'filter', value: nextFilter });
    updateUrlParams((params) => {
      if (nextFilter === 'all') params.delete('filter');
      else params.set('filter', nextFilter);
    });
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void handleScan(domainInput, { source: 'form' });
  };

  const handleProbeFromLeaderboard = useCallback((domain: string) => {
    window.scrollTo({ top: 0, behavior: getScrollBehavior() });
    void handleScan(domain, { source: 'leaderboard' });
  }, [handleScan]);

  const handleOpenBattlePoster = useCallback(
    (left: ProbeResult, right: ProbeResult) => {
      track('poster_action', { action: 'open', kind: 'battle' });
      setPosterPayload({ kind: 'battle', left, right });
    },
    []
  );

  const errorMessage = error
    ? error.kind === 'empty'
      ? t.scan.emptyDomainError(DEFAULT_DOMAIN)
      : localizeProbeError(error.response, locale)
    : null;

  return (
    <div className="site">
      <a href="#main-content" className="skip-link">{t.nav.skipToMain}</a>

      <header className="site-header">
        <div className="site-frame header-inner">
          <button
            type="button"
            className="site-brand"
            onClick={() => {
              handleSwitchMode('single');
              window.scrollTo({ top: 0, behavior: getScrollBehavior() });
            }}
          >
            <span className="brand-mark" aria-hidden="true" />
            <span>{t.nav.brand}</span>
          </button>

          <nav className="site-nav" aria-label={t.nav.primaryAria}>
            <button
              type="button"
              aria-current={mode === 'single' ? 'page' : undefined}
              onClick={() => handleSwitchMode('single')}
            >
              {t.nav.check}
            </button>
            <button
              type="button"
              aria-current={mode === 'battle' ? 'page' : undefined}
              onClick={() => handleSwitchMode('battle')}
            >
              {t.nav.compare}
            </button>
            <a href="#leaderboard">{t.nav.leaderboard}</a>
            <button
              type="button"
              onClick={toggleLocale}
              className="lang-toggle"
              aria-label={t.nav.switchLanguageAria}
              title={t.nav.switchLanguageAria}
              lang={locale === 'zh' ? 'en' : 'zh-CN'}
            >
              <Globe size={15} aria-hidden="true" />
              <span>{t.nav.switchLanguageLabel}</span>
            </button>
            <button
              type="button"
              onClick={toggleTheme}
              className="theme-toggle"
              aria-label={theme === 'light' ? t.nav.switchToDark : t.nav.switchToLight}
            >
              {theme === 'light' ? (
                <Moon size={17} aria-hidden="true" />
              ) : (
                <Sun size={17} aria-hidden="true" />
              )}
            </button>
          </nav>
        </div>
      </header>

      <main id="main-content" className="site-frame main-content" tabIndex={-1}>
        {mode === 'single' ? (
          <div className="scan-workspace">
            <section className="scan-intro" aria-labelledby="scan-title">
              <div className="scan-intro-copy">
                <h1 id="scan-title" className="page-title">
                  {t.scan.titleLine1}<br />{t.scan.titleLine2}
                </h1>

                <form onSubmit={handleFormSubmit} className="scan-form">
                  <label htmlFor="domain-input" className="sr-only">{t.scan.inputLabel}</label>
                  <div className="scan-input">
                    <input
                      id="domain-input"
                      ref={inputRef}
                      name="domain"
                      type="text"
                      inputMode="url"
                      autoComplete="off"
                      autoCorrect="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      value={domainInput}
                      onChange={(e) => {
                        setDomainInput(e.target.value);
                        setError(null);
                      }}
                      aria-invalid={Boolean(errorMessage)}
                      aria-describedby={errorMessage ? 'domain-error' : undefined}
                      placeholder="example.com"
                    />
                    {domainInput && (
                      <button
                        type="button"
                        onClick={() => {
                          setDomainInput('');
                          setError(null);
                          inputRef.current?.focus();
                        }}
                        aria-label={t.scan.clearInputAria}
                      >
                        <X size={16} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                  <button type="submit" disabled={scanning} className="scan-submit">
                    {scanning ? t.scan.checking : t.scan.check}
                    {scanning ? (
                      <Loader2 size={17} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                    ) : (
                      <ArrowRight size={18} aria-hidden="true" />
                    )}
                  </button>
                </form>

                {errorMessage && <p id="domain-error" className="scan-error" role="alert">{errorMessage}</p>}

                <div className="domain-examples">
                  <span>{t.scan.tryLabel}</span>
                  {QUICK_DOMAINS.map((domain) => (
                    <button
                      key={domain}
                      type="button"
                      disabled={scanning}
                      onClick={() => void handleScan(domain, { source: 'quick' })}
                      translate="no"
                    >
                      {domain}
                    </button>
                  ))}
                </div>
              </div>

              <figure className="signal-figure" aria-label={t.scan.signalAria}>
                <div className="signal-grid" aria-hidden="true" />
                <div className="signal-orbits" aria-hidden="true">
                  {[1, 2, 3, 4, 5].map((ring) => <i key={ring} style={{ '--ring': ring } as React.CSSProperties} />)}
                  <span />
                </div>
                <span className="signal-protocol" translate="no">TLS 1.3</span>
              </figure>
            </section>

            {scanning && !result ? (
              <ResultStageSkeleton />
            ) : (
              result && (
                <ResultStage
                  key={result.domain}
                  result={result}
                  activeTab={activeTab}
                  onTabChange={handleTabChange}
                  rescanning={scanning}
                  rescanRetryAfter={rescanRetryAfter?.domain === result.domain ? rescanRetryAfter : null}
                  onRescan={(domain) => void handleScan(domain, { forceRefresh: true, source: 'rescan' })}
                  onQuickScan={(domain) => void handleScan(domain, { source: 'suggested' })}
                  onOpenPoster={(report) => {
                    track('poster_action', { action: 'open', kind: 'single' });
                    setPosterPayload({ kind: 'single', result: report });
                  }}
                  onNotify={showToast}
                />
              )
            )}
          </div>
        ) : (
          <BattleStage
            initialLeft={battlePair.left}
            initialRight={battlePair.right}
            initialSource={battleSource}
            autoRunKey={battleAutoRunKey}
            onOpenBattlePoster={handleOpenBattlePoster}
            onResults={rememberResults}
            onUrlSync={handleSyncSearch}
          />
        )}

        <LeaderboardPanel
          data={leaderboard}
          sessionResults={sessionResults}
          rankingDay={rankingDay}
          filter={leaderboardFilter}
          onFilterChange={handleFilterChange}
          onProbeDomain={handleProbeFromLeaderboard}
          probing={scanning}
        />
        <MythBusterSection />
      </main>

      <QingyeFooter />

      {posterPayload && (
        <Suspense fallback={null}>
          <PosterModal
            payload={posterPayload}
            defaultTheme={theme}
            onClose={() => setPosterPayload(null)}
          />
        </Suspense>
      )}
      <ToastBanner toast={toast} />
    </div>
  );
}
