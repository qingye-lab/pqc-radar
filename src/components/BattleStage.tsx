import { ArrowLeftRight, ArrowRight, Loader2, Share2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { track, type EventMap } from '../lib/analytics';
import { checkDomain } from '../lib/api';
import { localizeProbeError, useI18n } from '../lib/i18n';
import { PERSONAL_SITE_DOMAIN } from '../lib/links';
import { certificateStatus, certificateValidity, formatCheckedAt, keyExchangeStatus, keyExchangeType } from '../lib/report';
import { BATTLE_PRESETS } from '../shared/presets';
import type { ProbeError, ProbeResult } from '../shared/types';
import { compareBattle, localizeVerdict } from '../shared/verdict';
import { ResultStageSkeleton } from './ResultStage';

interface BattleStageProps {
  initialLeft: string;
  initialRight: string;
  initialSource?: EventMap['battle_run']['source'];
  autoRunKey: number;
  onOpenBattlePoster: (left: ProbeResult, right: ProbeResult) => void;
  onResults: (results: ProbeResult[]) => void;
  onUrlSync?: (search: string) => void;
}

type Side = 'left' | 'right';
type BattleError =
  | { side: Side; kind: 'empty' }
  | { side: Side; kind: 'single'; domain: string; response: ProbeError }
  | { side: 'left'; kind: 'both'; leftDomain: string; leftResponse: ProbeError; rightDomain: string; rightResponse: ProbeError };

function updateComparisonUrl(first: string, second: string): string | null {
  try {
    const url = new URL(window.location.href);
    url.searchParams.delete('domain');
    url.searchParams.delete('tab');
    url.searchParams.set('pk', `${first},${second}`);
    window.history.replaceState(null, '', url.toString());
    return url.search;
  } catch {
    return null;
  }
}

export function BattleStage({
  initialLeft,
  initialRight,
  initialSource = 'deep_link',
  autoRunKey,
  onOpenBattlePoster,
  onResults,
  onUrlSync,
}: BattleStageProps) {
  const { locale, t } = useI18n();
  const b = t.battle;

  const [inputs, setInputs] = useState({ left: initialLeft, right: initialRight });
  const [results, setResults] = useState<[ProbeResult, ProbeResult] | null>(null);
  const [error, setError] = useState<BattleError | null>(null);
  const [loading, setLoading] = useState(false);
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
      const rhs = right.trim();

      function showError(next: BattleError) {
        setError(next);
        (next.side === 'left' ? leftRef : rightRef).current?.focus();
      }

      if (!a || !rhs) {
        showError({ side: !a ? 'left' : 'right', kind: 'empty' });
        return;
      }

      request.current?.abort();
      const controller = new AbortController();
      request.current = controller;
      setLoading(true);
      setError(null);
      setInputs({ left: a, right: rhs });

      const options = { signal: controller.signal, record };
      const [first, second] = await Promise.all([checkDomain(a, options), checkDomain(rhs, options)]);
      if (controller.signal.aborted) return;

      request.current = null;
      setLoading(false);
      const available = [first, second].filter((result): result is ProbeResult => result.ok);
      if (available.length) onResults(available);
      if (!first.ok && !second.ok) {
        const rateLimited = first.code === 'RATE_LIMITED' || second.code === 'RATE_LIMITED';
        track('battle_run', {
          source,
          outcome: rateLimited ? 'rate_limited' : 'error',
          error_code: rateLimited ? 'RATE_LIMITED' : first.code,
        });
        showError({
          side: 'left',
          kind: 'both',
          leftDomain: a,
          leftResponse: first,
          rightDomain: rhs,
          rightResponse: second,
        });
        return;
      }
      if (!first.ok) {
        track('battle_run', {
          source,
          outcome: first.code === 'RATE_LIMITED' ? 'rate_limited' : 'error',
          error_code: first.code,
        });
        showError({ side: 'left', kind: 'single', domain: a, response: first });
        return;
      }
      if (!second.ok) {
        track('battle_run', {
          source,
          outcome: second.code === 'RATE_LIMITED' ? 'rate_limited' : 'error',
          error_code: second.code,
        });
        showError({ side: 'right', kind: 'single', domain: rhs, response: second });
        return;
      }

      const pqcCount =
        (first.keyExchange.isPostQuantum ? 1 : 0) + (second.keyExchange.isPostQuantum ? 1 : 0);
      track('battle_run', { source, outcome: 'ok', pqc_count: pqcCount });

      setResults([first, second]);
      setInputs({ left: first.displayDomain, right: second.displayDomain });
      const search = updateComparisonUrl(first.displayDomain, second.displayDomain);
      if (search !== null) onUrlSync?.(search);
    },
    [onResults, onUrlSync]
  );

  useEffect(() => {
    void runBattle(initialLeft, initialRight, false, initialSource);
    return () => {
      if (request.current) {
        request.current.abort();
        request.current = null;
        setLoading(false);
      }
    };
  }, [autoRunKey, initialLeft, initialRight, initialSource, runBattle]);

  const swapDomains = () => {
    setInputs({ left: inputs.right, right: inputs.left });
    setError(null);
    if (results && inputs.left === results[0].displayDomain && inputs.right === results[1].displayDomain) {
      setResults([results[1], results[0]]);
      const search = updateComparisonUrl(results[1].displayDomain, results[0].displayDomain);
      if (search !== null) onUrlSync?.(search);
    }
  };

  const errorMessage = error
    ? error.kind === 'empty'
      ? b.emptyError
      : error.kind === 'single'
        ? locale === 'en'
          ? `${error.domain}: ${localizeProbeError(error.response, locale)}`
          : `${error.domain}：${localizeProbeError(error.response, locale)}`
        : locale === 'en'
          ? `${error.leftDomain}: ${localizeProbeError(error.leftResponse, locale)}; ${error.rightDomain}: ${localizeProbeError(error.rightResponse, locale)}`
          : `${error.leftDomain}：${localizeProbeError(error.leftResponse, locale)}；${error.rightDomain}：${localizeProbeError(error.rightResponse, locale)}`
    : null;

  const localizedVerdicts = results ? results.map((res) => localizeVerdict(res, locale)) : null;
  const comparison = results ? compareBattle(results[0], results[1], locale) : null;
  const rows = results && localizedVerdicts && [
    { label: b.rows.scoringVersion, values: localizedVerdicts.map((v) => v.scoringVersion) },
    { label: b.rows.score, values: localizedVerdicts.map((v) => `${v.grade} · ${v.score} / 100`) },
    { label: b.rows.keyExchange, values: results.map(({ keyExchange }) => keyExchange.name) },
    { label: b.rows.exchangeType, values: results.map((r) => keyExchangeType(r, locale)) },
    { label: b.rows.protocol, values: results.map(({ protocol }) => protocol) },
    { label: b.rows.alpn, values: results.map(({ alpn }) => alpn ?? b.notNegotiated) },
    { label: b.rows.cipher, values: results.map(({ cipher }) => cipher.standardName) },
    { label: b.rows.certValidation, values: results.map((r) => certificateStatus(r, locale)) },
    { label: b.rows.chromeCa, values: localizedVerdicts.map((v) => v.scoreBreakdown.find(({ id }) => id === 'chrome_ca')?.observed ?? b.unknown) },
    { label: b.rows.certValidity, values: results.map((r) => certificateValidity(r, locale)) },
    { label: b.rows.publicKey, values: results.map(({ chain }) => chain[0]?.publicKeyDetail ?? b.unknown) },
    { label: b.rows.handshake, values: results.map(({ latencyMs }) => `${latencyMs} ms`) },
    { label: b.rows.connectedIp, values: results.map(({ resolvedIp }) => resolvedIp) },
    { label: b.rows.checkedAt, values: results.map(({ checkedAt }) => formatCheckedAt(checkedAt, locale)) },
  ];

  return (
    <div className="scan-workspace">
      <section aria-labelledby="comparison-title">
        <h1 id="comparison-title" className="page-title">{b.title}</h1>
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
              aria-label={side === 'left' ? b.firstDomainAria : b.secondDomainAria}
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
            aria-label={b.swapAria}
            className="compare-swap"
            onClick={swapDomains}
          >
            <ArrowLeftRight size={18} aria-hidden="true" />
          </button>
          <button type="submit" disabled={loading} className="scan-submit">
            {loading ? b.checking : b.compare}
            {loading ? (
              <Loader2 size={17} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
            ) : <ArrowRight size={18} aria-hidden="true" />}
          </button>
        </form>
        {errorMessage && <p id="battle-error" className="scan-error" role="alert">{errorMessage}</p>}
        <div className="domain-examples compare-examples">
          <span>{b.tryLabel}</span>
          {BATTLE_PRESETS.map(({ left, right }) => (
            <button key={`${left}-${right}`} type="button" disabled={loading} onClick={() => void runBattle(left, right, true, 'preset')} translate="no">
              {left} / {right}
            </button>
          ))}
        </div>
      </section>

      {loading && !results && <ResultStageSkeleton />}
      {results && rows && comparison && (
        <section className="report animate-fade-up" aria-labelledby="comparison-result" aria-busy={loading}>
          <div className="comparison-heading">
            <h2 id="comparison-result" className="sr-only">{b.resultSrTitle}</h2>
            <p className="comparison-verdict">
              <strong>{comparison.headline}</strong>
              <span> · {comparison.subline}</span>
            </p>
          </div>
          <table className="comparison-table">
            <thead>
              <tr>
                <td />
                {results.map((result, index) => (
                  <th key={index} scope="col">
                    <span translate="no">{result.displayDomain}</span>
                    <p data-pqc={result.keyExchange.isPostQuantum}>{keyExchangeStatus(result, locale)}</p>
                    {!result.authorized && <p className="report-issue">{b.certInvalid}</p>}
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
          <div className="report-bar report-bar-end">
            <button type="button" className="report-share-btn" onClick={() => onOpenBattlePoster(...results)}>
              <Share2 size={14} strokeWidth={1.85} aria-hidden="true" />
              <span>{b.share}</span>
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
