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

export const MAX_PER_BASE_DOMAIN = 2;

const TWO_PART_PUBLIC_SUFFIXES = new Set([
  'co.uk',
  'org.uk',
  'ac.uk',
  'gov.uk',
  'com.cn',
  'net.cn',
  'org.cn',
  'gov.cn',
  'edu.cn',
  'com.hk',
  'com.tw',
  'co.jp',
  'ne.jp',
  'or.jp',
  'com.au',
  'net.au',
  'org.au',
  'com.br',
  'com.sg',
  'co.kr',
  'co.in',
  'co.nz',
]);

export function registrableBaseDomain(domain: string): string {
  const normalized = domain.trim().toLowerCase().replace(/\.$/, '');
  const labels = normalized.split('.').filter(Boolean);
  if (labels.length <= 2) return labels.join('.');
  const lastTwo = labels.slice(-2).join('.');
  if (TWO_PART_PUBLIC_SUFFIXES.has(lastTwo) && labels.length >= 3) {
    return labels.slice(-3).join('.');
  }
  return lastTwo;
}

export function isPriorityDomain(domain: string, ranges: readonly string[]): boolean {
  return ranges.some((range) => range.startsWith('*.')
    ? domain.endsWith(range.slice(1))
    : domain === range);
}

export function applyDomainDiversityCap<T extends { domain: string }>(
  orderedSites: readonly T[],
  priorityDomains: readonly string[] = [],
  limit = 100,
  maxPerBase = MAX_PER_BASE_DOMAIN,
): T[] {
  if (limit <= 0) return [];
  const perBaseCount = new Map<string, number>();
  const selected: T[] = [];
  for (const site of orderedSites) {
    if (selected.length >= limit) break;
    const isPriority = priorityDomains.length > 0 && isPriorityDomain(site.domain, priorityDomains);
    const base = registrableBaseDomain(site.domain);
    const count = perBaseCount.get(base) ?? 0;
    if (!isPriority && count >= maxPerBase) {
      continue;
    }
    perBaseCount.set(base, count + 1);
    selected.push(site);
  }
  return selected;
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
