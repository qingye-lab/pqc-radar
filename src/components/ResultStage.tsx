import { ArrowRight, ChevronDown, RefreshCw, Share2 } from 'lucide-react';
import { lazy, Suspense, useEffect, useState } from 'react';
import { GRADE_TOKENS } from '../lib/gradeStyles';
import { certificateStatus, certificateValidity, formatCheckedAt, keyExchangeStatus, keyExchangeType } from '../lib/report';
import type { CertAuthIssueKind, ProbeResult } from '../shared/types';
import { chromeCaGate } from '../shared/verdict';

const CertChainFlow = lazy(() =>
  import('./CertChainFlow').then((m) => ({ default: m.CertChainFlow }))
);
const UpgradeGuide = lazy(() =>
  import('./UpgradeGuide').then((m) => ({ default: m.UpgradeGuide }))
);

export type DetailTab = 'diagnosis' | 'chain' | 'upgrade';

const TAB_ORDER = [
  { id: 'diagnosis', label: '评分依据' },
  { id: 'chain', label: '证书链' },
  { id: 'upgrade', label: '升级配置' },
] as const;

const CERT_ISSUES: Partial<Record<CertAuthIssueKind, string>> = {
  hostname_mismatch: '域名与证书不匹配',
  expired: '证书已过期',
  not_yet_valid: '证书尚未生效',
  incomplete_chain: '证书链不完整',
  self_signed: '自签名证书',
  revoked: '证书已吊销',
  other: '证书校验失败',
};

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
  return (
    <section className="report report-loading" aria-label="正在检测" aria-busy="true">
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
  const [rescanCooldownSec, setRescanCooldownSec] = useState(0);
  const { verdict, keyExchange, displayDomain, checkedAt } = result;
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
  const issue = CERT_ISSUES[verdict.authIssueKind];
  const suggestedDomain = verdict.suggestedDomain;

  const handleRescanClick = () => {
    if (rescanning || rescanCooldownSec > 0) return;
    setRescanCooldownSec(RESCAN_COOLDOWN_SEC);
    onRescan(result.domain);
  };

  const handleTabKeyDown = (event: React.KeyboardEvent, index: number) => {
    let nextIndex: number;
    switch (event.key) {
      case 'ArrowRight': nextIndex = (index + 1) % TAB_ORDER.length; break;
      case 'ArrowLeft': nextIndex = (index + TAB_ORDER.length - 1) % TAB_ORDER.length; break;
      case 'Home': nextIndex = 0; break;
      case 'End': nextIndex = TAB_ORDER.length - 1; break;
      default: return;
    }
    event.preventDefault();
    const target = TAB_ORDER[nextIndex].id;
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
            {keyExchangeStatus(result)}
          </p>
          {result.pqcIntolerant && (
            <p className="report-notice">目标在后量子握手阶段无响应或断开，探针已回退经典握手完成检测。</p>
          )}
          {issue && <p className="report-issue">{issue}</p>}
          {suggestedDomain && (
            <button
              type="button"
              className="report-text-button"
              disabled={rescanning}
              onClick={() => onQuickScan(suggestedDomain)}
            >
              检测 <span translate="no">{suggestedDomain}</span>
              <ArrowRight size={14} aria-hidden="true" />
            </button>
          )}
        </div>
        <div className="report-grade" style={{ color: grade.fgVar }}>
          <span className="report-grade-letter">{verdict.grade}<span className="sr-only"> 级</span></span>
          <span className="report-grade-score">{verdict.score} / 100</span>
        </div>
      </div>

      <dl className="report-facts">
        <div>
          <dt>密钥交换组</dt>
          <dd translate="no">{keyExchange.name}</dd>
        </div>
        <div>
          <dt>协议</dt>
          <dd translate="no">{result.protocol}{result.alpn && ` · ${result.alpn}`}</dd>
        </div>
        <div>
          <dt>站点证书</dt>
          <dd>{certificateStatus(result)} · {certificateValidity(result)}</dd>
        </div>
        <div>
          <dt>握手耗时</dt>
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
            <span>检测详情</span>
          </button>
          <span className="report-bar-dot" aria-hidden="true">·</span>
          <time dateTime={checkedAt}>{formatCheckedAt(checkedAt)}</time>
          {result.cached && <span className="report-bar-tag">缓存</span>}
          <button
            type="button"
            className="report-rescan-link"
            onClick={handleRescanClick}
            disabled={rescanning || rescanCooldownSec > 0}
            title={rescanCooldownSec > 0 ? `请 ${rescanCooldownSec} 秒后再重测` : '绕过缓存重新检测'}
          >
            <RefreshCw size={12} className={rescanning ? 'animate-spin motion-reduce:animate-none' : undefined} aria-hidden="true" />
            <span>{rescanCooldownSec > 0 ? `${rescanCooldownSec}s` : '重测'}</span>
          </button>
        </div>

        <button type="button" className="report-share-btn" onClick={() => onOpenPoster(result)}>
          <Share2 size={14} strokeWidth={1.85} aria-hidden="true" />
          <span>分享</span>
        </button>
      </div>

      <div id="report-details" hidden={!activeTab}>
        {activeTab && (
          <>
            <div role="tablist" aria-label="检测详情分类" className="report-tabs">
              {TAB_ORDER.map(({ id, label }, index) => (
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
                  {label}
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
                    <div><dt>评分版本</dt><dd translate="no">{verdict.scoringVersion}</dd></div>
                    <div><dt>密钥交换类型</dt><dd>{keyExchangeType(result)}</dd></div>
                    <div><dt>密码套件</dt><dd translate="no">{result.cipher.standardName}</dd></div>
                    <div><dt>ALPN</dt><dd translate="no">{result.alpn ?? '未协商'}</dd></div>
                    <div><dt>连接 IP</dt><dd translate="no">{result.resolvedIp}</dd></div>
                    <div><dt>网站证书公钥</dt><dd translate="no">{leaf?.publicKeyDetail ?? '未知'}</dd></div>
                    <div><dt>证书到期</dt><dd>{leaf ? formatCheckedAt(leaf.validTo) : '未知'}</dd></div>
                  </dl>
                  {verdict.score < verdict.rawScore && (
                    <p className="diagnosis-total">
                      分项合计 {verdict.rawScore} · 封顶 {verdict.score}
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
                              ? <>等级门槛 · {chromeCaGate(item)}<small>不计分</small></>
                              : `${item.earned} / ${item.max}`}
                          </span>
                        )}
                      </li>
                    ))}
                  </ol>
                </div>
              )}

              {activeTab === 'chain' && (
                <Suspense fallback={null}>
                  <CertChainFlow
                    chain={result.chain}
                    authorized={result.authorized}
                    authorizationError={result.authorizationError}
                    authIssueKind={verdict.authIssueKind}
                    domain={displayDomain}
                  />
                </Suspense>
              )}
              {activeTab === 'upgrade' && (
                <Suspense fallback={null}>
                  <UpgradeGuide result={result} onNotify={onNotify} />
                </Suspense>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
