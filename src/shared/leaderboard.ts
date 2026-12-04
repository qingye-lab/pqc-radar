import type { ProbeResult } from './types.js';

export interface PopularDomain {
  domain: string;
  rank: number;
}

export interface PopularList {
  domains: PopularDomain[];
  publishedOn: string;
  sourceUrl: string;
}

export type RankedProbe = Pick<ProbeResult, 'domain' | 'displayDomain' | 'checkedAt' | 'latencyMs' | 'protocol' | 'authorized'> & {
  keyExchange: Pick<ProbeResult['keyExchange'], 'name' | 'isPostQuantum'>;
  verdict: Pick<ProbeResult['verdict'], 'grade' | 'score' | 'scoringVersion'>;
};

export interface LeaderboardResponse {
  popular: PopularList | null;
  popularResults?: RankedProbe[];
  priorityDomains?: readonly string[];
  ranking: {
    status: 'ready' | 'unavailable' | 'disabled';
    rows: RankedProbe[];
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function rankingDayStart(at = Date.now()): number {
  return Math.floor(at / DAY_MS) * DAY_MS;
}

export function rankingDayEnd(at = Date.now()): number {
  return rankingDayStart(at) + DAY_MS;
}

export function isRankingDay(checkedAt: string, dayStart: number): boolean {
  const timestamp = Date.parse(checkedAt);
  return timestamp >= dayStart && timestamp < rankingDayEnd(dayStart);
}
