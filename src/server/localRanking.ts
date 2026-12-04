import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { rankingDayEnd, rankingDayStart, type RankedProbe } from '../shared/leaderboard.js';
import { scoringVersionAt } from '../shared/scoringPolicy.js';
import { RANK_CAPACITY, RANK_LIMIT, type RankingStore } from './ranking.js';
import { applyDomainDiversityCap, orderRankedSites } from './rankingOrder.js';

function decodeSqlRows(rows: ReadonlyArray<{ payload?: unknown }>): RankedProbe[] {
  const decoded: RankedProbe[] = [];
  for (const row of rows) {
    if (typeof row.payload !== 'string') continue;
    try {
      const parsed = JSON.parse(row.payload) as RankedProbe;
      if (
        parsed &&
        typeof parsed === 'object' &&
        typeof parsed.domain === 'string' &&
        parsed.verdict &&
        typeof parsed.verdict === 'object' &&
        typeof parsed.verdict.score === 'number'
      ) {
        decoded.push(parsed);
      }
    } catch {
      // Skip corrupted payloads so a single bad row never breaks leaderboard reads.
    }
  }
  return decoded;
}

export function createLocalRanking(path: string): RankingStore & { close(): void } {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 1000;
    CREATE TABLE IF NOT EXISTS scored_leaderboard (
      scoring_version TEXT NOT NULL,
      domain TEXT NOT NULL,
      measured_at INTEGER NOT NULL,
      score INTEGER NOT NULL,
      payload TEXT NOT NULL,
      PRIMARY KEY (scoring_version, domain)
    );
    CREATE INDEX IF NOT EXISTS idx_scored_leaderboard_version_time
      ON scored_leaderboard (scoring_version, measured_at);
  `);

  const save = db.prepare(`
    INSERT INTO scored_leaderboard (scoring_version, domain, measured_at, score, payload) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (scoring_version, domain) DO UPDATE SET
      measured_at = excluded.measured_at, score = excluded.score, payload = excluded.payload
    WHERE excluded.measured_at > scored_leaderboard.measured_at
  `);
  const prune = db.prepare(`
    DELETE FROM scored_leaderboard WHERE scoring_version = ? AND domain IN (
      SELECT domain FROM scored_leaderboard WHERE scoring_version = ? ORDER BY measured_at DESC, domain DESC LIMIT -1 OFFSET ?
    )
  `);
  const expire = db.prepare('DELETE FROM scored_leaderboard WHERE measured_at < ?');
  const legacyTable = db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'leaderboard'").get();
  const expireLegacy = legacyTable ? db.prepare('DELETE FROM leaderboard WHERE measured_at < ?') : null;

  function purgeExpired(cutoff: number) {
    expire.run(cutoff);
    expireLegacy?.run(cutoff);
  }
  const list = db.prepare(`
    SELECT payload FROM scored_leaderboard
    WHERE scoring_version = ? AND measured_at >= ? AND measured_at < ?
  `);
  const findByDomains = db.prepare(`
    SELECT payload FROM scored_leaderboard
    WHERE scoring_version = ? AND measured_at >= ? AND measured_at < ?
      AND domain IN (SELECT value FROM json_each(?))
  `);

  return {
    async save(row) {
      const timestamp = Date.parse(row.checkedAt);
      const cutoff = rankingDayStart();
      const version = row.verdict.scoringVersion;
      db.exec('BEGIN IMMEDIATE');
      try {
        purgeExpired(cutoff);
        if (timestamp >= cutoff && timestamp < rankingDayEnd(cutoff)) {
          save.run(version, row.domain, timestamp, row.verdict.score, JSON.stringify(row));
          prune.run(version, version, RANK_CAPACITY);
        }
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    async list(priorityDomains: readonly string[] = []) {
      const now = Date.now();
      const cutoff = rankingDayStart(now);
      purgeExpired(cutoff);
      const rows = decodeSqlRows(list.all(scoringVersionAt(now), cutoff, rankingDayEnd(now)));
      return applyDomainDiversityCap(orderRankedSites(rows, priorityDomains), priorityDomains, RANK_LIMIT);
    },
    async findByDomains(domains) {
      if (!domains.length) return [];
      const now = Date.now();
      const cutoff = rankingDayStart(now);
      purgeExpired(cutoff);
      return decodeSqlRows(
        findByDomains.all(scoringVersionAt(now), cutoff, rankingDayEnd(now), JSON.stringify(domains))
      );
    },
    close() {
      db.close();
    },
  };
}
