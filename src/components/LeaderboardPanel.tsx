import { ArrowLeft, ArrowRight, ArrowUpRight, ChevronDown } from 'lucide-react';
import { Fragment, useState } from 'react';
import { track } from '../lib/analytics';
import { GRADE_TOKENS } from '../lib/gradeStyles';
import { useI18n } from '../lib/i18n';
import { isRankingDay, type LeaderboardResponse, type RankedProbe } from '../shared/leaderboard';
import { getPresetDomains } from '../shared/presets';
import { scoringVersionAt } from '../shared/scoringPolicy';

export type LeaderboardFilter = 'all' | 'pqc' | 'classical';

interface LeaderboardPanelProps {
  data: LeaderboardResponse | null;
  sessionResults: readonly (RankedProbe & { ranked?: boolean })[];
  rankingDay: number;
  filter: LeaderboardFilter;
  onFilterChange: (filter: LeaderboardFilter) => void;
  onProbeDomain?: (domain: string) => void;
  probing?: boolean;
}

interface DisplayRow {
  domain: string;
  label: string;
  rank: number;
  result?: RankedProbe;
}

const SORT_IDS: readonly LeaderboardFilter[] = ['all', 'pqc', 'classical'] as const;

const PAGE_SIZE = 12;

function rankTime(iso: string) {
  return `${iso.slice(0, 16).replace('T', ' ')} UTC`;
}

export function LeaderboardPanel({
  data,
  sessionResults,
  rankingDay,
  filter,
  onFilterChange,
  onProbeDomain,
  probing = false,
}: LeaderboardPanelProps) {
  const { locale, t } = useI18n();
  const lb = t.leaderboard;

  const [section, setSection] = useState<'popular' | 'scores'>('popular');
  const [page, setPage] = useState(0);
  const [expandedDomain, setExpandedDomain] = useState<string | null>(null);
  const version = scoringVersionAt(rankingDay);
  const isCurrent = (result: RankedProbe) =>
    result.verdict.scoringVersion === version && isRankingDay(result.checkedAt, rankingDay);
  const measured = new Map<string, RankedProbe>();
  for (const result of [...(data?.popularResults ?? []), ...sessionResults]) {
    if (!isCurrent(result)) continue;
    const previous = measured.get(result.domain);
    if (!previous || Date.parse(previous.checkedAt) <= Date.parse(result.checkedAt)) {
      measured.set(result.domain, result);
    }
  }

  const popular = data?.popular;
  const presetDomains = getPresetDomains(locale);
  const popularDomains = popular
    ? popular.domains.map(({ domain, rank }) => ({ domain, rank, label: domain }))
    : presetDomains.map(({ domain, label }, index) => ({ domain, label, rank: index + 1 }));
  const popularRows: DisplayRow[] = popularDomains.map((site) => ({ ...site, result: measured.get(site.domain) }));
  const publicRanking = data?.ranking.status === 'ready';
  let rankRows: RankedProbe[];
  if (publicRanking) {
    const baseRows = data.ranking.rows.filter(isCurrent);
    const merged = new Map<string, RankedProbe>(baseRows.map((row) => [row.domain, row]));
    let changed = false;
    for (const result of sessionResults) {
      if (!isCurrent(result) || result.ranked !== true) continue;
      const existing = merged.get(result.domain);
      if (!existing || Date.parse(existing.checkedAt) < Date.parse(result.checkedAt)) {
        merged.set(result.domain, result);
        changed = true;
      }
    }
    rankRows = changed
      ? [...merged.values()]
          .sort((a, b) => b.verdict.score - a.verdict.score || (a.domain === b.domain ? 0 : a.domain < b.domain ? 1 : -1))
          .slice(0, 100)
      : baseRows;
  } else {
    rankRows = [...sessionResults.filter(isCurrent)].sort(
      (a, b) => b.verdict.score - a.verdict.score || (a.domain === b.domain ? 0 : a.domain < b.domain ? 1 : -1)
    );
  }
  const scoreRows: DisplayRow[] = rankRows.map((result, index) => ({
    domain: result.domain, label: result.displayDomain, rank: index + 1, result,
  }));
  const rows = (section === 'popular' ? popularRows : scoreRows).filter(({ result }) => (
    filter === 'all' || (result && result.keyExchange.isPostQuantum === (filter === 'pqc'))
  ));
  const numberOfPages = Math.max(Math.ceil(rows.length / PAGE_SIZE), 1);
  const currentPage = Math.min(page, numberOfPages - 1);
  const pageRows = rows.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);

  return (
    <section id="leaderboard" className="leaderboard" aria-labelledby="leaderboard-title">
      <header className="leaderboard-heading">
        <h2 id="leaderboard-title" className="section-title">{lb.title}</h2>
        <p>
          {section === 'popular' && (
            popular ? (
              <>
                <a
                  href={popular.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => track('outbound_click', { target: 'tranco', placement: 'leaderboard' })}
                >
                  Tranco <ArrowUpRight size={12} aria-hidden="true" />
                </a>
                {' · '}
                {popular.publishedOn}
                {' · '}
              </>
            ) : data ? (
              lb.fallbackSourcePrefix
            ) : null
          )}
          {new Date(rankingDay).toISOString().slice(0, 10)} UTC
        </p>
      </header>

      <div className="leaderboard-toolbar">
        <div className="leaderboard-switch" role="group" aria-label={lb.sectionGroupAria}>
          <button
            type="button"
            aria-pressed={section === 'popular'}
            onClick={() => {
              setSection('popular');
              setPage(0);
              setExpandedDomain(null);
              track('leaderboard_interact', { action: 'switch_section', value: 'popular' });
            }}
          >
            {lb.popularTab}
          </button>
          <button
            type="button"
            aria-pressed={section === 'scores'}
            onClick={() => {
              setSection('scores');
              setPage(0);
              setExpandedDomain(null);
              track('leaderboard_interact', { action: 'switch_section', value: 'scores' });
            }}
          >
            {publicRanking ? lb.publicRankingTab : lb.sessionRankingTab}
          </button>
        </div>
        <div className="leaderboard-filter" role="group" aria-label={lb.filterGroupAria}>
          {SORT_IDS.map((id) => (
            <button key={id} type="button" aria-pressed={id === filter} onClick={() => { onFilterChange(id); setPage(0); setExpandedDomain(null); }}>
              {lb.filters[id]}
            </button>
          ))}
        </div>
      </div>

      <div className="leaderboard-table-frame">
        <table className="leaderboard-table">
          <caption className="sr-only">{section === 'popular' ? lb.captionPopular : lb.captionScores}</caption>
          <thead>
            <tr>
              <th scope="col">{lb.columns.domain}</th>
              <th scope="col">{lb.columns.gradeScore}</th>
              <th scope="col" className="leaderboard-extra">{lb.columns.keyExchange}</th>
              <th scope="col" className="leaderboard-extra">{section === 'popular' ? lb.columns.certTrust : lb.columns.checkedAt}</th>
              <th scope="col"><span className="sr-only">{lb.columns.actions}</span></th>
            </tr>
          </thead>
          <tbody>
            {pageRows.length === 0 && (
              <tr><td colSpan={5} className="leaderboard-empty">{lb.empty}</td></tr>
            )}
            {pageRows.map(({ domain, label, rank, result }) => {
              const expanded = expandedDomain === domain;
              const detailsId = `rank-result-${rank}`;
              return (
                <Fragment key={domain}>
                  <tr>
                    <th scope="row">
                      <div className="leaderboard-domain">
                        <span aria-label={lb.rankAria(rank)}>{rank}</span>
                        <a href={`https://${domain}/`} target="_blank" rel="noopener noreferrer" aria-label={lb.visitAria(domain)} translate="no">
                          {label} <ArrowUpRight size={12} aria-hidden="true" />
                        </a>
                      </div>
                      {result && <small className="leaderboard-compact" translate="no">{result.keyExchange.name}</small>}
                    </th>
                    <td>
                      {result ? (
                        <strong style={{ color: GRADE_TOKENS[result.verdict.grade].fgVar }}>
                          {result.verdict.grade} / {result.verdict.score}
                        </strong>
                      ) : lb.noResult}
                    </td>
                    <td className="leaderboard-extra" translate="no">{result?.keyExchange.name ?? '—'}</td>
                    <td className="leaderboard-extra">
                      {result ? (
                        section === 'popular'
                          ? <span data-authorized={result.authorized}>{result.authorized ? lb.certPass : lb.certFail}</span>
                          : <time dateTime={result.checkedAt}>{rankTime(result.checkedAt)}</time>
                      ) : '—'}
                    </td>
                    <td className="leaderboard-operation">
                      {result ? (
                        <button
                          type="button"
                          aria-label={lb.toggleResultAria(expanded, domain)}
                          aria-expanded={expanded}
                          aria-controls={detailsId}
                          onClick={() => setExpandedDomain(expanded ? null : domain)}
                        >
                          {expanded ? lb.collapse : lb.view} <ChevronDown size={13} aria-hidden="true" />
                        </button>
                      ) : onProbeDomain ? (
                        <button
                          type="button"
                          className="leaderboard-probe-btn"
                          disabled={probing}
                          aria-label={lb.probeAria(domain)}
                          onClick={() => onProbeDomain(domain)}
                        >
                          {lb.check}
                        </button>
                      ) : null}
                    </td>
                  </tr>
                  {result && (
                    <tr id={detailsId} hidden={!expanded} className="leaderboard-snapshot">
                      <td colSpan={5}>
                        <dl>
                          <div><dt>{lb.snapshot.checkedAt}</dt><dd><time dateTime={result.checkedAt}>{rankTime(result.checkedAt)}</time></dd></div>
                          <div><dt>{lb.snapshot.protocol}</dt><dd>{result.protocol}</dd></div>
                          <div><dt>{lb.snapshot.keyExchange}</dt><dd translate="no">{result.keyExchange.name}</dd></div>
                          <div><dt>{lb.snapshot.certTrust}</dt><dd>{result.authorized ? lb.certPass : lb.certFail}</dd></div>
                          <div><dt>{lb.snapshot.handshake}</dt><dd>{result.latencyMs} ms</dd></div>
                        </dl>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}

          </tbody>
        </table>
      </div>

      {numberOfPages > 1 && (
        <nav className="leaderboard-pagination" aria-label={lb.paginationAria}>
          <button
            type="button"
            className="report-text-button"
            disabled={currentPage === 0}
            onClick={() => {
              setPage(currentPage - 1);
              setExpandedDomain(null);
            }}
          >
            <ArrowLeft size={15} aria-hidden="true" /> {lb.prevPage}
          </button>
          <span aria-live="polite">{currentPage + 1} / {numberOfPages}</span>
          <button
            type="button"
            className="report-text-button"
            disabled={currentPage + 1 === numberOfPages}
            onClick={() => {
              setPage(currentPage + 1);
              setExpandedDomain(null);
            }}
          >
            {lb.nextPage} <ArrowRight size={15} aria-hidden="true" />
          </button>
        </nav>
      )}
    </section>
  );
}
