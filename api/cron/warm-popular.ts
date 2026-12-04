import type { IncomingMessage, ServerResponse } from 'node:http';
import { createRedisRankingFromEnv } from '../../src/server/ranking.js';
import { serveWarmPopular } from '../../src/server/warmPopular.js';

const store = createRedisRankingFromEnv();

export default function handler(req: IncomingMessage, res: ServerResponse) {
  return serveWarmPopular(req, res, store);
}
