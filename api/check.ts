import type { IncomingMessage, ServerResponse } from 'node:http';
import { serveProbe } from '../src/server/http';
import { createRedisRankingFromEnv } from '../src/server/ranking';

const store = createRedisRankingFromEnv();

export default function handler(req: IncomingMessage, res: ServerResponse) {
  return serveProbe(req, res, store);
}
