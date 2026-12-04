import { ArrowLeftRight, ArrowRight, Check, Image, Link2, Loader2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { track, type EventMap } from '../lib/analytics';
import { checkDomain } from '../lib/api';
import { certificateStatus, certificateValidity, formatCheckedAt, keyExchangeStatus, keyExchangeType, shareResultUrl } from '../lib/report';
import { PERSONAL_SITE_DOMAIN } from '../shared/links';
import { BATTLE_PRESETS } from '../shared/presets';
import type { ProbeResult } from '../shared/types';
import { ResultStageSkeleton } from './ResultStage';

interface BattleStageProps {
  initialLeft: string;
  initialRight: string;
  initialSource?: EventMap['battle_run']['source'];
  autoRunKey: number;
  onOpenBattlePoster: (left: ProbeResult, right: ProbeResult) => void;
  onResults: (results: ProbeResult[]) => void;
  onNotify: (message: string, tone?: 'ok' | 'info' | 'error') => void;
}

type Side = 'left' | 'right';

function updateComparisonUrl(first: string, second: string) {
  const url = new URL(window.location.href);
  url.searchParams.delete('domain');
  url.searchParams.delete('tab');
  url.searchParams.set('pk', `${first},${second}`);
  window.history.replaceState(null, '', url);
}


export function BattleStage({
  initialLeft,
  initialRight,
  initialSource = 'deep_link',
  autoRunKey,
  onOpenBattlePoster,
  onResults,
  onNotify,
}: BattleStageProps) {
  const [inputs, setInputs] = useState({ left: initialLeft, right: initialRight });
  const [results, setResults] = useState<[ProbeResult, ProbeResult] | null>(null);
  const [error, setError] = useState<{ side: Side; message: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState('');
  const leftRef = useRef<HTMLInputElement>(null);
  const rightRef = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);

  const runBattle = useCallback(
    async (
      left: string,
      right: string,
      record = false,
      source: EventMap['battle_run']['source'] = 'form'
    ) => {
      const a = left.trim();
      const b = right.trim();

      function showError(side: Side, message: string) {
        setError({ side, message });
        (side === 'left' ? leftRef : rightRef).current?.focus();
      }

      if (!a || !b) {
        showError(!a ? 'left' : 'right', '请输入两个公网域名。');
        return;
      }

      request.current?.abort();
      const controller = new AbortController();
      request.current = controller;
      setLoading(true);
      setError(null);
      setInputs({ left: a, right: b });

      const options = { signal: controller.signal, record };
      const [first, second] = await Promise.all([checkDomain(a, options), checkDomain(b, options)]);
      if (controller.signal.aborted) return;

      request.current = null;
      setLoading(false);
      const available = [first, second].filter((result): result is ProbeResult => result.ok);
      if (available.length) onResults(available);
      if (!first.ok) {
        track('battle_run', {
          source,
          outcome: first.code === 'RATE_LIMITED' ? 'rate_limited' : 'error',
          error_code: first.code,
        });
        showError('left', `${a}：${first.error}`);
        return;
      }
      if (!second.ok) {
        track('battle_run', {
          source,
          outcome: second.code === 'RATE_LIMITED' ? 'rate_limited' : 'error',
          error_code: second.code,
        });
        showError('right', `${b}：${second.error}`);
        return;
      }

      const pqcCount =
        (first.keyExchange.isPostQuantum ? 1 : 0) + (second.keyExchange.isPostQuantum ? 1 : 0);
      track('battle_run', { source, outcome: 'ok', pqc_count: pqcCount });

      setResults([first, second]);
      setInputs({ left: first.displayDomain, right: second.displayDomain });
      updateComparisonUrl(first.displayDomain, second.displayDomain);
    },
    [onResults]
  );

  useEffect(() => {
    void runBattle(initialLeft, initialRight, false, initialSource);
    return () => request.current?.abort();
  }, [autoRunKey, initialLeft, initialRight, initialSource, runBattle]);

  const swapDomains = () => {
    setInputs({ left: inputs.right, right: inputs.left });
    setError(null);
    if (results && inputs.left === results[0].displayDomain && inputs.right === results[1].displayDomain) {
      setResults([results[1], results[0]]);
      updateComparisonUrl(results[1].displayDomain, results[0].displayDomain);
    }
  };

  const shareUrl = results ? shareResultUrl([results[0].displayDomain, results[1].displayDomain]) : '';
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedUrl(shareUrl);
      track('share_link', { surface: 'battle' });
      onNotify('对比链接已复制');
    } catch {
      onNotify('复制链接失败', 'error');
    }
  };

  const rows = results && [
    { label: '评分版本', values: results.map(({ verdict }) => verdict.scoringVersion) },
    { label: '检测评分', values: results.map(({ verdict }) => `${verdict.grade} · ${verdict.score} / 100`) },
    { label: '密钥交换组', values: results.map(({ keyExchange }) => keyExchange.name) },
    { label: '交换类型', values: results.map(keyExchangeType) },
    { label: '协议', values: results.map(({ protocol }) => protocol) },
    { label: 'ALPN', values: results.map(({ alpn }) => alpn ?? '未协商') },
    { label: '密码套件', values: results.map(({ cipher }) => cipher.standardName) },
    { label: '证书校验', values: results.map(certificateStatus) },
    { label: 'Chrome CA 迁移', values: results.map(({ verdict }) => verdict.scoreBreakdown.find(({ id }) => id === 'chrome_ca')?.observed ?? '未知') },
    { label: '证书有效期', values: results.map(certificateValidity) },
    { label: '证书公钥', values: results.map(({ chain }) => chain[0]?.publicKeyDetail ?? '未知') },
    { label: '握手耗时', values: results.map(({ latencyMs }) => `${latencyMs} ms`) },
    { label: '连接 IP', values: results.map(({ resolvedIp }) => resolvedIp) },
    { label: '检测时间', values: results.map(({ checkedAt }) => formatCheckedAt(checkedAt)) },
  ];

  return (
    <div className="scan-workspace">
      <section aria-labelledby="comparison-title">
        <h1 id="comparison-title" className="page-title">双域对比</h1>
        <p className="intro-description">同时检测两个网站，比较密钥交换、协议与证书。</p>
        <form
          className="compare-form"
          onSubmit={(event) => {
            event.preventDefault();
            void runBattle(inputs.left, inputs.right, true, 'form');
          }}
        >
          {(['left', 'right'] as const).map((side) => (
            <input
              key={side}
              id={`battle-${side}-input`}
              ref={side === 'left' ? leftRef : rightRef}
              aria-label={side === 'left' ? '第一个域名' : '第二个域名'}
              aria-invalid={error?.side === side}
              aria-describedby={error?.side === side ? 'battle-error' : undefined}
              type="text"
              inputMode="url"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              value={inputs[side]}
              placeholder={side === 'left' ? PERSONAL_SITE_DOMAIN : 'github.com'}
              onChange={(event) => {
                setInputs({ ...inputs, [side]: event.target.value });
                setError(null);
              }}
            />
          ))}
          <button
            type="button"
            disabled={loading}
            aria-label="互换域名"
            className="compare-swap"
            onClick={swapDomains}
          >
            <ArrowLeftRight size={18} aria-hidden="true" />
          </button>
          <button type="submit" disabled={loading} className="scan-submit">
            {loading ? '检测中' : '对比'}
            {loading ? (
              <Loader2 size={17} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
            ) : <ArrowRight size={18} aria-hidden="true" />}
          </button>
        </form>
        {error && <p id="battle-error" className="scan-error" role="alert">{error.message}</p>}
        <p className="ranking-note mt-2">手动检测的公开域名与分数可列入排行。</p>
        <div className="domain-examples compare-examples">
          <span>试测</span>
          {BATTLE_PRESETS.map(({ left, right }) => (
            <button key={left} type="button" disabled={loading} onClick={() => void runBattle(left, right, true, 'preset')} translate="no">
              {left} / {right}
            </button>
          ))}
        </div>
      </section>

      {loading && !results && <ResultStageSkeleton />}
      {results && rows && (
        <section className="report animate-fade-up" aria-labelledby="comparison-result" aria-busy={loading}>
          <div className="comparison-heading">
            <h2 id="comparison-result">检测结果</h2>
          </div>
          <table className="comparison-table">
            <thead>
              <tr>
                <td />
                {results.map((result, index) => (
                  <th key={index} scope="col">
                    <span translate="no">{result.displayDomain}</span>
                    <p data-pqc={result.keyExchange.isPostQuantum}>{keyExchangeStatus(result)}</p>
                    {!result.authorized && <p className="report-issue">证书校验未通过</p>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(({ label, values }) => (
                <tr key={label}>
                  <th scope="row">{label}</th>
                  {values.map((value, index) => <td key={index} translate="no">{value}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
          <div className="report-actions">
            <div className="report-action-group">
              <button type="button" className="report-share" onClick={() => onOpenBattlePoster(...results)}>
                <Image size={16} aria-hidden="true" /> 分享图片
              </button>
              <button type="button" className="report-text-button" onClick={() => void copyLink()}>
                {copiedUrl === shareUrl ? <Check size={16} aria-hidden="true" /> : <Link2 size={16} aria-hidden="true" />}
                {copiedUrl === shareUrl ? '链接已复制' : '复制链接'}
              </button>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
