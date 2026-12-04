import { normalizeDomain } from './domain.js';

export const DEFAULT_RANK_PRIORITY_DOMAINS = ['yanqing.li', '*.yanqing.li'] as const;

export function parseRankPriorityDomains(value?: string): readonly string[] {
  if (value === undefined) return DEFAULT_RANK_PRIORITY_DOMAINS;

  const domains = new Set<string>();
  for (const entry of value.split(/[\s,]+/)) {
    if (!entry) continue;
    const wildcard = entry.startsWith('*.');
    const name = wildcard ? entry.slice(2) : entry;
    if (/[/:@?#*]/.test(name)) continue;
    const domain = normalizeDomain(name);
    if (domain.ok) domains.add(wildcard ? `*.${domain.domain}` : domain.domain);
  }
  return [...domains];
}

function isPriorityDomain(domain: string, ranges: readonly string[]): boolean {
  return ranges.some((range) => range.startsWith('*.')
    ? domain.endsWith(range.slice(1))
    : domain === range);
}

export function orderRankedSites<T extends { domain: string; verdict: { score: number } }>(
  sites: readonly T[],
  priorityDomains: readonly string[],
): T[] {
  return [...sites].sort((a, b) => {
    const scoreDifference = b.verdict.score - a.verdict.score;
    if (scoreDifference) return scoreDifference;

    const priorityDifference = Number(isPriorityDomain(b.domain, priorityDomains))
      - Number(isPriorityDomain(a.domain, priorityDomains));
    if (priorityDifference) return priorityDifference;
    return a.domain === b.domain ? 0 : a.domain < b.domain ? 1 : -1;
  });
}
