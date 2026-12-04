import { normalizeDomain } from '../shared/domain.js';

function extractEntries(value?: string | readonly string[]): readonly string[] {
  if (value === undefined) return [];
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed.filter((item): item is string => typeof item === 'string');
      }
    } catch {
      // Fall back to delimiter-based parsing when not valid JSON.
    }
  }
  return trimmed.split(/[\s,]+/);
}

export function parseRankPriorityDomains(value?: string | readonly string[]): readonly string[] {
  const domains = new Set<string>();
  for (const rawEntry of extractEntries(value)) {
    const entry = rawEntry.trim();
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
  priorityDomains: readonly string[] = [],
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
