import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createLocalRanking } from '../src/server/localRanking.js';
import { createRedisRankingFromEnv } from '../src/server/ranking.js';
import { redisRestConfig } from '../src/server/redisConfig.js';
import { warmPopularDomains } from '../src/server/warmPopular.js';

function loadEnvFiles() {
  if (typeof process.loadEnvFile !== 'function') return;
  for (const filename of ['.env.local', '.env']) {
    const filePath = resolve(process.cwd(), filename);
    if (!existsSync(filePath)) continue;
    try {
      process.loadEnvFile(filePath);
    } catch {
      // Ignore unreadable or malformed optional env files.
    }
  }
}

function printHelp() {
  console.log(`Usage: pnpm warm:popular [-- <options>]

Options:
  --limit <n>          Max domains to process (default: 100)
  --offset <n>         0-based start offset in Tranco list (default: 0)
  --concurrency <n>    Concurrent TLS probes, 1..10 (default: 6)
  --budget <ms>        Per-pass time budget in ms, 3000..55000 (default: 48000)
  --force              Re-probe domains even if already measured today
  --local              Force local SQLite store even if Redis env vars exist
  --remote <baseUrl>   Call remote /api/cron/warm-popular in a resume loop
  --secret <token>     Bearer token for --remote (defaults to CRON_SECRET)
  -h, --help           Show this help message
`);
}

function parsePositiveInt(raw, flagName, min = 0) {
  const value = Number.parseInt(String(raw ?? ''), 10);
  if (!Number.isFinite(value) || value < min) {
    throw new Error(`Invalid value for ${flagName}: ${raw}`);
  }
  return value;
}

function parseArgs(argv) {
  const opts = {
    limit: 100,
    offset: 0,
    concurrency: 6,
    budgetMs: undefined,
    force: false,
    local: false,
    remote: null,
    secret: null,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--') continue;
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
      continue;
    }
    if (arg === '--force') {
      opts.force = true;
      continue;
    }
    if (arg === '--local') {
      opts.local = true;
      continue;
    }

    const eqIdx = arg.indexOf('=');
    const flag = eqIdx >= 0 ? arg.slice(0, eqIdx) : arg;
    const nextValue = () => {
      if (eqIdx >= 0) return arg.slice(eqIdx + 1);
      i += 1;
      if (i >= argv.length) {
        throw new Error(`Missing value for ${flag}`);
      }
      return argv[i];
    };

    switch (flag) {
      case '--limit':
        opts.limit = parsePositiveInt(nextValue(), '--limit', 1);
        break;
      case '--offset':
        opts.offset = parsePositiveInt(nextValue(), '--offset', 0);
        break;
      case '--concurrency':
        opts.concurrency = parsePositiveInt(nextValue(), '--concurrency', 1);
        break;
      case '--budget':
      case '--budget-ms':
        opts.budgetMs = parsePositiveInt(nextValue(), flag, 3000);
        break;
      case '--remote':
        opts.remote = nextValue().trim().replace(/\/+$/, '');
        break;
      case '--secret':
        opts.secret = nextValue().trim();
        break;
      default:
        throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return opts;
}

function formatDuration(ms) {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`;
}

async function runRemote(opts) {
  const secret = opts.secret || process.env.CRON_SECRET?.trim();
  if (!secret) {
    console.error('Error: CRON_SECRET is required for --remote mode. Pass --secret <token> or set CRON_SECRET.');
    process.exit(1);
  }

  let currentOffset = opts.offset;
  let remainingQuota = opts.limit;
  let passes = 0;
  let totalProcessed = 0;
  let totalSucceeded = 0;
  let totalFailed = 0;
  let totalSkipped = 0;
  let totalListSize = 0;
  let publishedOn = null;
  let finalRemaining = 0;
  const startedAt = Date.now();

  console.log(`Remote warming ${opts.remote}/api/cron/warm-popular (offset=${opts.offset}, limit=${opts.limit}, concurrency=${opts.concurrency}, force=${opts.force})`);

  while (currentOffset !== null && remainingQuota > 0) {
    passes += 1;
    const passLimit = Math.min(100, remainingQuota);
    const params = new URLSearchParams({
      offset: String(currentOffset),
      limit: String(passLimit),
      concurrency: String(opts.concurrency),
    });
    if (opts.force) params.set('force', '1');
    if (opts.budgetMs) params.set('budgetMs', String(opts.budgetMs));

    const endpoint = `${opts.remote}/api/cron/warm-popular?${params.toString()}`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secret}`,
        Accept: 'application/json',
      },
    });

    const text = await res.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      // Handled below if response is non-JSON.
    }

    if (!res.ok || !data || !data.ok) {
      const msg = data?.error || text || res.statusText;
      console.error(`[pass ${passes}] HTTP ${res.status} failed: ${msg}`);
      process.exit(1);
    }

    publishedOn = data.publishedOn ?? publishedOn;
    totalListSize = data.total ?? totalListSize;
    totalProcessed += data.processed;
    totalSucceeded += data.succeeded;
    totalFailed += data.failed;
    totalSkipped += data.skippedExisting;
    finalRemaining = data.remaining;

    console.log(
      `[pass ${passes}] offset=${data.startOffset} processed=${data.processed} (ok=${data.succeeded} skip=${data.skippedExisting} fail=${data.failed}) nextOffset=${data.nextOffset ?? 'done'} remaining=${data.remaining} duration=${formatDuration(data.durationMs)}`
    );

    remainingQuota -= data.processed;
    if (data.nextOffset === null || data.processed === 0 || data.nextOffset <= currentOffset) {
      break;
    }
    currentOffset = data.nextOffset;
  }

  console.log('\n--- Remote Warm Summary ---');
  console.log(
    JSON.stringify(
      {
        mode: 'remote',
        remote: opts.remote,
        publishedOn,
        total: totalListSize,
        passes,
        processed: totalProcessed,
        succeeded: totalSucceeded,
        skippedExisting: totalSkipped,
        failed: totalFailed,
        remaining: finalRemaining,
        durationMs: Date.now() - startedAt,
      },
      null,
      2
    )
  );
}

async function runDirect(opts) {
  const redisCfg = opts.local ? null : redisRestConfig(process.env);
  let localStore = null;
  let store = null;
  let storageLabel = '';

  if (redisCfg) {
    store = createRedisRankingFromEnv(process.env);
    let host = redisCfg.url;
    try {
      host = new URL(redisCfg.url).host;
    } catch {
      // Keep raw url fallback
    }
    storageLabel = `Upstash Redis (${host})`;
  } else {
    const dbPath = resolve(process.env.PQC_RANKING_DB || '.pqc-data/leaderboard.sqlite');
    localStore = createLocalRanking(dbPath);
    store = localStore;
    storageLabel = `Local SQLite (${dbPath})`;
  }

  console.log(`Node ${process.version} | OpenSSL ${process.versions.openssl}`);
  console.log(`Storage: ${storageLabel}`);
  console.log(`Warming popular domains (offset=${opts.offset}, limit=${opts.limit}, concurrency=${opts.concurrency}, force=${opts.force})...\n`);

  const startedAt = Date.now();
  let currentOffset = opts.offset;
  let remainingQuota = opts.limit;
  let passes = 0;
  let totalProcessed = 0;
  let totalSucceeded = 0;
  let totalFailed = 0;
  let totalSkipped = 0;
  let totalListSize = 0;
  let publishedOn = null;
  let finalRemaining = 0;

  try {
    while (currentOffset !== null && remainingQuota > 0) {
      passes += 1;
      const summary = await warmPopularDomains({
        store,
        env: process.env,
        offset: currentOffset,
        limit: Math.min(100, remainingQuota),
        concurrency: opts.concurrency,
        budgetMs: opts.budgetMs,
        force: opts.force,
        onProgress(event) {
          const width = Math.max(2, String(event.total).length);
          const tag = `[${String(event.index + 1).padStart(width, '0')}/${event.total}]`;
          if (event.status === 'ok') {
            console.log(`${tag} ${event.domain} -> ${event.grade} ${event.score} ${event.keyExchange} ${event.latencyMs}ms`);
          } else if (event.status === 'skipped') {
            console.log(`[skip] ${tag} ${event.domain}`);
          } else {
            console.log(`[fail] ${tag} ${event.domain} -> ${event.error ?? 'unknown error'}`);
          }
        },
      });

      publishedOn = summary.publishedOn ?? publishedOn;
      totalListSize = summary.total;
      totalProcessed += summary.processed;
      totalSucceeded += summary.succeeded;
      totalFailed += summary.failed;
      totalSkipped += summary.skippedExisting;
      finalRemaining = summary.remaining;
      remainingQuota -= summary.processed;

      if (summary.nextOffset === null || summary.processed === 0 || summary.nextOffset <= currentOffset) {
        break;
      }
      currentOffset = summary.nextOffset;
    }
  } finally {
    localStore?.close();
  }

  const durationMs = Date.now() - startedAt;
  console.log('\n--- Warm Summary ---');
  console.log(
    JSON.stringify(
      {
        mode: redisCfg ? 'redis' : 'sqlite',
        publishedOn,
        total: totalListSize,
        passes,
        processed: totalProcessed,
        succeeded: totalSucceeded,
        skippedExisting: totalSkipped,
        failed: totalFailed,
        remaining: finalRemaining,
        durationMs,
        duration: formatDuration(durationMs),
      },
      null,
      2
    )
  );
}

loadEnvFiles();

let opts;
try {
  opts = parseArgs(process.argv.slice(2));
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  printHelp();
  process.exit(1);
}

if (opts.help) {
  printHelp();
  process.exit(0);
}

if (opts.remote) {
  await runRemote(opts);
} else {
  await runDirect(opts);
}
