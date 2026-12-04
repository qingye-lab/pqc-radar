import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import { serveLeaderboard, serveProbe } from './src/server/http';
import { createLocalRanking } from './src/server/localRanking';

function localProbeApi(path: string, priorityDomains?: string): Plugin {
  return {
    name: 'pqc-radar-local-probe-api',
    configureServer(server) {
      let store: ReturnType<typeof createLocalRanking> | null = null;
      const getStore = () => {
        try {
          store ??= createLocalRanking(path);
          return store;
        } catch {
          return null;
        }
      };
      server.httpServer?.once('close', () => store?.close());
      server.middlewares.use('/api/check', (req, res) => void serveProbe(req, res, req.method === 'POST' ? getStore() : null));
      server.middlewares.use('/api/leaderboard', (req, res) => void serveLeaderboard(req, res, getStore(), {
        env: priorityDomains !== undefined ? { ...process.env, PQC_RANK_PRIORITY_DOMAINS: priorityDomains } : process.env,
      }));
    },
  };
}

function socialCover(siteUrl?: string): Plugin {
  const coverPath = '/share-cover.png';
  const cover = siteUrl ? new URL(coverPath, siteUrl).href : coverPath;
  return {
    name: 'pqc-radar-social-cover',
    transformIndexHtml: () => [
      { tag: 'meta', attrs: { property: 'og:image', content: cover } },
      { tag: 'meta', attrs: { name: 'twitter:image', content: cover } },
    ],
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), ['VITE_', 'PQC_']);
  const vercelHost = process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL;
  const siteUrl = env.VITE_SITE_URL || (vercelHost && `https://${vercelHost}`) || 'https://pqc.yanqing.li';
  return {
    plugins: [
      react(),
      tailwindcss(),
      localProbeApi(resolve(env.PQC_RANKING_DB || '.pqc-data/leaderboard.sqlite'), env.PQC_RANK_PRIORITY_DOMAINS),
      socialCover(siteUrl),
    ],
    server: { port: 5178 },
  };
});
