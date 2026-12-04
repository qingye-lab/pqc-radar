import { normalizeDomain } from '../shared/domain.js';
import type { PopularList } from '../shared/leaderboard.js';

const BASE = 'https://tranco-list.eu';
const LIMIT = 100;
const DAY = 24 * 60 * 60 * 1000;

let lastList: PopularList | null = null;
let nextUpdate = 0;
let inFlight: Promise<PopularList | null> | null = null;

async function fetchList(): Promise<PopularList | null> {
  const signal = AbortSignal.timeout(4500);
  for (const daysAgo of [0, 1]) {
    const date = new Date(Date.now() - daysAgo * DAY).toISOString().slice(0, 10);
    const meta = await fetch(`${BASE}/api/lists/date/${date}`, { signal });
    if (meta.status === 404) continue;
    if (!meta.ok) throw new Error('Tranco metadata unavailable');
    const { list_id: id, available } = await meta.json() as { list_id?: string; available?: boolean };
    if (!available || !id || !/^[a-z0-9]+$/i.test(id)) continue;

    const csv = await fetch(`${BASE}/download/${id}/${LIMIT}`, { signal });
    if (!csv.ok) throw new Error('Tranco list unavailable');
    const domains = (await csv.text()).trim().split(/\r?\n/).slice(0, LIMIT).flatMap((line) => {
      const [order, value] = line.split(',');
      const rank = Number(order);
      if (!Number.isInteger(rank) || rank < 1 || rank > LIMIT || !value) return [];
      const parsed = normalizeDomain(value);
      return parsed.ok ? [{ domain: parsed.domain, rank }] : [];
    });
    if (domains.length) return { domains, publishedOn: date, sourceUrl: `${BASE}/list/${id}` };
  }
  return null;
}

export function getPopularList(): Promise<PopularList | null> {
  if (Date.now() < nextUpdate) return Promise.resolve(lastList);
  if (inFlight) return inFlight;

  inFlight = fetchList().catch(() => null).then((list) => {
    if (list) lastList = list;
    nextUpdate = Date.now() + (list ? 6 * 60 * 60 * 1000 : 5 * 60 * 1000);
    inFlight = null;
    return lastList;
  });
  return inFlight;
}
