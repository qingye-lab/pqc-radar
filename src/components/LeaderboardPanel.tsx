import { ArrowLeft, ArrowRight, ArrowUpRight, ChevronDown } from 'lucide-react';
import { Fragment, useState } from 'react';
import { track } from '../lib/analytics';
import { GRADE_TOKENS } from '../lib/gradeStyles';
import { isRankingDay, type LeaderboardResponse, type RankedProbe } from '../shared/leaderboard';
import { scoringVersionAt } from '../shared/scoringPolicy';
import { PRESET_DOMAINS } from '../shared/presets';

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

const SORTS = [
  { id: 'all', label: '全部' },
  { id: 'pqc', label: '后量子' },
  { id: 'classical', label: '其他' },
] as const;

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
  const popularDomains = popular
    ? popular.domains.map(({ domain, rank }) => ({ domain, rank, label: domain }))
    : PRESET_DOMAINS.map(({ domain, label }, index) => ({ domain, label, rank: index + 1 }));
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
        <h2 id="leaderboard-title" className="section-title">站点实测榜</h2>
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
              '常用站点 · '
            ) : null
          )}
          {new Date(rankingDay).toISOString().slice(0, 10)} UTC
        </p>
      </header>

      <div className="leaderboard-toolbar">
        <div className="leaderboard-switch" role="group" aria-label="榜单">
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
            热门域名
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
            {publicRanking ? '公开排行' : '检测排行'}
          </button>
        </div>
        <div className="leaderboard-filter" role="group" aria-label="筛选实测站点">
          {SORTS.map(({ id, label }) => (
            <button key={id} type="button" aria-pressed={id === filter} onClick={() => { onFilterChange(id); setPage(0); setExpandedDomain(null); }}>
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="leaderboard-table-frame">
        <table className="leaderboard-table">
          <caption className="sr-only">{section === 'popular' ? '热门域名检测数据' : '域名检测分数排行'}</caption>
          <thead>
            <tr>
              <th scope="col">域名</th>
              <th scope="col">评级 / 分数</th>
              <th scope="col" className="leaderboard-extra">密钥交换</th>
              <th scope="col" className="leaderboard-extra">{section === 'popular' ? '证书校验' : '检测时间'}</th>
              <th scope="col"><span className="sr-only">操作</span></th>
            </tr>
          </thead>
          <tbody>
            {pageRows.length === 0 && (
              <tr><td colSpan={5} className="leaderboard-empty">暂无符合条件的检测结果。</td></tr>
            )}
            {pageRows.map(({ domain, label, rank, result }) => {
              const expanded = expandedDomain === domain;
              const detailsId = `rank-result-${rank}`;
              return (
                <Fragment key={domain}>
                  <tr>
                    <th scope="row">
                      <div className="leaderboard-domain">
                        <span aria-label={`第 ${rank} 位`}>{rank}</span>
                        <a href={`https://${domain}/`} target="_blank" rel="noopener noreferrer" aria-label={`访问 ${domain}（新标签页）`} translate="no">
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
                      ) : '暂无结果'}
                    </td>
                    <td className="leaderboard-extra" translate="no">{result?.keyExchange.name ?? '—'}</td>
                    <td className="leaderboard-extra">
                      {result ? (
                        section === 'popular'
                          ? <span data-authorized={result.authorized}>{result.authorized ? '通过' : '未通过'}</span>
                          : <time dateTime={result.checkedAt}>{rankTime(result.checkedAt)}</time>
                      ) : '—'}
                    </td>
                    <td className="leaderboard-operation">
                      {result ? (
                        <button
                          type="button"
                          aria-label={`${expanded ? '收起' : '查看'} ${domain} 的已有结果`}
                          aria-expanded={expanded}
                          aria-controls={detailsId}
                          onClick={() => setExpandedDomain(expanded ? null : domain)}
                        >
                          {expanded ? '收起' : '查看'} <ChevronDown size={13} aria-hidden="true" />
                        </button>
                      ) : onProbeDomain ? (
                        <button
                          type="button"
                          className="leaderboard-probe-btn"
                          disabled={probing}
                          aria-label={`实测 ${domain}`}
                          onClick={() => onProbeDomain(domain)}
                        >
                          检测
                        </button>
                      ) : null}
                    </td>
                  </tr>
                  {result && (
                    <tr id={detailsId} hidden={!expanded} className="leaderboard-snapshot">
                      <td colSpan={5}>
                        <dl>
                          <div><dt>实测时间</dt><dd><time dateTime={result.checkedAt}>{rankTime(result.checkedAt)}</time></dd></div>
                          <div><dt>协议</dt><dd>{result.protocol}</dd></div>
                          <div><dt>密钥交换</dt><dd translate="no">{result.keyExchange.name}</dd></div>
                          <div><dt>证书校验</dt><dd>{result.authorized ? '通过' : '未通过'}</dd></div>
                          <div><dt>握手耗时</dt><dd>{result.latencyMs} ms</dd></div>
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
        <nav className="leaderboard-pagination" aria-label="榜单分页">
          <button
            type="button"
            className="report-text-button"
            disabled={currentPage === 0}
            onClick={() => {
              setPage(currentPage - 1);
              setExpandedDomain(null);
            }}
          >
            <ArrowLeft size={15} aria-hidden="true" /> 上一页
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
            下一页 <ArrowRight size={15} aria-hidden="true" />
          </button>
        </nav>
      )}
    </section>
  );
}
