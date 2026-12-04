import { ArrowRight, ChevronDown, RefreshCw, Share2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { GRADE_TOKENS } from '../lib/gradeStyles';
import { useI18n } from '../lib/i18n';
import { certificateStatus, certificateValidity, formatCheckedAt, keyExchangeStatus, keyExchangeType } from '../lib/report';
import type { ProbeResult } from '../shared/types';
import { chromeCaGate, localizeVerdict } from '../shared/verdict';
import { CertChainFlow } from './CertChainFlow';
import { UpgradeGuide } from './UpgradeGuide';

export type DetailTab = 'diagnosis' | 'chain' | 'upgrade';

const TAB_IDS: readonly DetailTab[] = ['diagnosis', 'chain', 'upgrade'] as const;

const RESCAN_COOLDOWN_SEC = 30;

interface ResultStageProps {
  result: ProbeResult;
  activeTab: DetailTab | null;
  onTabChange: (tab: DetailTab | null) => void;
  onRescan: (domain: string) => void;
  onQuickScan: (domain: string) => void;
  onOpenPoster: (result: ProbeResult) => void;
  onNotify: (message: string, tone?: 'ok' | 'info' | 'error') => void;
  rescanning: boolean;
  rescanRetryAfter?: { seconds: number; at: number } | null;
}

export function ResultStageSkeleton() {
  const { t } = useI18n();
  return (
    <section className="report report-loading" aria-label={t.result.loadingAria} aria-busy="true">
      <div className="report-header">
        <div className="space-y-3">
          <div className="h-8 w-48 rounded-sm bg-[var(--subtle)]" />
          <div className="h-4 w-32 rounded-sm bg-[var(--subtle)]" />
        </div>
      </div>
      <div className="report-loading-rule" aria-hidden="true" />
    </section>
  );
}

export function ResultStage({
  result,
  activeTab,
  onTabChange,
  onRescan,
  onQuickScan,
  onOpenPoster,
  onNotify,
  rescanning,
  rescanRetryAfter,
}: ResultStageProps) {
  const { locale, t } = useI18n();
  const [rescanCooldownSec, setRescanCooldownSec] = useState(0);
  const verdict = useMemo(() => localizeVerdict(result, locale), [result, locale]);
  const { keyExchange, displayDomain, checkedAt } = result;
  const coolingDown = rescanCooldownSec > 0;

  useEffect(() => {
    if (!coolingDown) return;
    const timer = window.setInterval(() => {
      setRescanCooldownSec((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [coolingDown]);

  useEffect(() => {
    if (!rescanRetryAfter || rescanRetryAfter.seconds <= 0) return;
    setRescanCooldownSec((prev) => Math.max(prev, rescanRetryAfter.seconds));
  }, [rescanRetryAfter]);

  const leaf = result.chain[0];
  const grade = GRADE_TOKENS[verdict.grade];
  const issue = t.result.certIssues[verdict.authIssueKind];
  const suggestedDomain = verdict.suggestedDomain;

  const handleRescanClick = () => {
    if (rescanning || rescanCooldownSec > 0) return;
    setRescanCooldownSec(RESCAN_COOLDOWN_SEC);
    onRescan(result.domain);
  };

  const handleTabKeyDown = (event: React.KeyboardEvent, index: number) => {
    let nextIndex: number;
    switch (event.key) {
      case 'ArrowRight': nextIndex = (index + 1) % TAB_IDS.length; break;
      case 'ArrowLeft': nextIndex = (index + TAB_IDS.length - 1) % TAB_IDS.length; break;
      case 'Home': nextIndex = 0; break;
      case 'End': nextIndex = TAB_IDS.length - 1; break;
      default: return;
    }
    event.preventDefault();
    const target = TAB_IDS[nextIndex];
    onTabChange(target);
    document.getElementById(`result-tab-${target}`)?.focus();
  };

  return (
    <section className="report animate-fade-up" aria-labelledby="report-domain" aria-busy={rescanning}>
      <div className="report-header">
        <div className="report-summary">
          <h2 id="report-domain" translate="no">{displayDomain}</h2>
          <p className="report-status" data-pqc={keyExchange.isPostQuantum}>
            <span aria-hidden="true" />
            {keyExchangeStatus(result, locale)}
          </p>
          {result.pqcIntolerant && (
            <p className="report-notice">{t.result.pqcIntolerantNotice}</p>
          )}
          {issue && <p className="report-issue">{issue}</p>}
          {suggestedDomain && (
            <button
              type="button"
              className="report-text-button"
              disabled={rescanning}
              onClick={() => onQuickScan(suggestedDomain)}
            >
              {t.result.checkSuggested} <span translate="no">{suggestedDomain}</span>
              <ArrowRight size={14} aria-hidden="true" />
            </button>
          )}
        </div>
        <div className="report-grade" style={{ color: grade.fgVar }}>
          <span className="report-grade-letter">{verdict.grade}<span className="sr-only">{t.result.gradeSrSuffix}</span></span>
          <span className="report-grade-score">{verdict.score} / 100</span>
        </div>
      </div>

      <dl className="report-facts">
        <div>
          <dt>{t.result.facts.keyExchange}</dt>
          <dd translate="no">{keyExchange.name}</dd>
        </div>
        <div>
          <dt>{t.result.facts.protocol}</dt>
          <dd translate="no">{result.protocol}{result.alpn && ` · ${result.alpn}`}</dd>
        </div>
        <div>
          <dt>{t.result.facts.certificate}</dt>
          <dd>{certificateStatus(result, locale)} · {certificateValidity(result, locale)}</dd>
        </div>
        <div>
          <dt>{t.result.facts.handshake}</dt>
          <dd>{result.latencyMs} ms</dd>
        </div>
      </dl>

      <div className="report-bar">
        <div className="report-bar-meta">
          <button
            type="button"
            className="report-detail-toggle"
            aria-expanded={activeTab !== null}
            aria-controls="report-details"
            onClick={() => onTabChange(activeTab ? null : 'diagnosis')}
          >
            <ChevronDown size={15} aria-hidden="true" />
            <span>{t.result.details}</span>
          </button>
          <span className="report-bar-dot" aria-hidden="true">·</span>
          <time dateTime={checkedAt}>{formatCheckedAt(checkedAt, locale)}</time>
          {result.cached && <span className="report-bar-tag">{t.result.cached}</span>}
          <button
            type="button"
            className="report-rescan-link"
            onClick={handleRescanClick}
            disabled={rescanning || rescanCooldownSec > 0}
            title={rescanCooldownSec > 0 ? t.result.rescanCooldownTitle(rescanCooldownSec) : t.result.rescanTitle}
          >
            <RefreshCw size={12} className={rescanning ? 'animate-spin motion-reduce:animate-none' : undefined} aria-hidden="true" />
            <span>{rescanCooldownSec > 0 ? `${rescanCooldownSec}s` : t.result.rescan}</span>
          </button>
        </div>

        <button type="button" className="report-share-btn" onClick={() => onOpenPoster(result)}>
          <Share2 size={14} strokeWidth={1.85} aria-hidden="true" />
          <span>{t.result.share}</span>
        </button>
      </div>

      <div id="report-details" hidden={!activeTab}>
        {activeTab && (
          <>
            <div role="tablist" aria-label={t.result.detailTabsAria} className="report-tabs">
              {TAB_IDS.map((id, index) => (
                <button
                  key={id}
                  id={`result-tab-${id}`}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === id}
                  aria-controls="result-detail-panel"
                  tabIndex={activeTab === id ? 0 : -1}
                  onClick={() => onTabChange(id)}
                  onKeyDown={(event) => handleTabKeyDown(event, index)}
                >
                  {t.result.tabs[id]}
                </button>
              ))}
            </div>

            <div
              id="result-detail-panel"
              role="tabpanel"
              tabIndex={0}
              aria-labelledby={`result-tab-${activeTab}`}
              className="report-detail-panel"
            >
              {activeTab === 'diagnosis' && (
                <div className="diagnosis">
                  <dl className="diagnosis-meta">
                    <div><dt>{t.result.meta.scoringVersion}</dt><dd translate="no">{verdict.scoringVersion}</dd></div>
                    <div><dt>{t.result.meta.keyExchangeType}</dt><dd>{keyExchangeType(result, locale)}</dd></div>
                    <div><dt>{t.result.meta.cipherSuite}</dt><dd translate="no">{result.cipher.standardName}</dd></div>
                    <div><dt>{t.result.meta.alpn}</dt><dd translate="no">{result.alpn ?? t.result.meta.alpnNone}</dd></div>
                    <div><dt>{t.result.meta.connectedIp}</dt><dd translate="no">{result.resolvedIp}</dd></div>
                    <div><dt>{t.result.meta.leafPublicKey}</dt><dd translate="no">{leaf?.publicKeyDetail ?? t.result.meta.unknown}</dd></div>
                    <div><dt>{t.result.meta.certExpires}</dt><dd>{leaf ? formatCheckedAt(leaf.validTo, locale) : t.result.meta.unknown}</dd></div>
                  </dl>
                  {verdict.score < verdict.rawScore && (
                    <p className="diagnosis-total">
                      {t.result.rawAndCapped(verdict.rawScore, verdict.score)}
                    </p>
                  )}
                  <ol className="diagnosis-list">
                    {verdict.scoreBreakdown.map((item) => (
                      <li key={item.id}>
                        <div>
                          <h3>{item.label} <code>{item.observed}</code></h3>
                          <p>{item.reason}</p>
                          {item.fix && <p>{item.fix}</p>}
                        </div>
                        {item.id !== 'grade_cap' && (
                          <span className="diagnosis-score" data-status={item.status}>
                            {item.id === 'chrome_ca'
                              ? <>{t.result.chromeCaGatePrefix}{chromeCaGate(item, locale)}<small>{t.result.unscored}</small></>
                              : `${item.earned} / ${item.max}`}
                          </span>
                        )}
                      </li>
                    ))}
                  </ol>
                </div>
              )}

              {activeTab === 'chain' && (
                <CertChainFlow
                  chain={result.chain}
                  authorized={result.authorized}
                  authorizationError={result.authorizationError}
                  authIssueKind={verdict.authIssueKind}
                  domain={displayDomain}
                />
              )}
              {activeTab === 'upgrade' && <UpgradeGuide result={result} verdict={verdict} onNotify={onNotify} />}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
