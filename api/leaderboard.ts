import type { IncomingMessage, ServerResponse } from 'node:http';
import { serveLeaderboard } from '../src/server/http';
import { createRedisRankingFromEnv } from '../src/server/ranking';

const store = createRedisRankingFromEnv();

export default function handler(req: IncomingMessage, res: ServerResponse) {
  return serveLeaderboard(req, res, store);
}
