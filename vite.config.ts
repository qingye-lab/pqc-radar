import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import { serveLeaderboard, serveProbe } from './src/server/http';
import { createLocalRanking } from './src/server/localRanking';

function localProbeApi(path: string, loadedEnv: Record<string, string>): Plugin {
  const devEnv: NodeJS.ProcessEnv = { ...process.env };
  for (const [key, value] of Object.entries(loadedEnv)) {
    if (value !== undefined && devEnv[key] === undefined) {
      devEnv[key] = value;
    }
  }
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
      server.middlewares.use(
        '/api/check',
        (req, res) => void serveProbe(req, res, req.method === 'POST' ? getStore() : null, { env: devEnv }),
      );
      server.middlewares.use(
        '/api/leaderboard',
        (req, res) => void serveLeaderboard(req, res, getStore(), { env: devEnv }),
      );
    },
  };
}

function socialCover(siteUrl?: string): Plugin {
  const coverPath = '/share-cover.png';
  let cover = coverPath;
  const trimmed = siteUrl?.trim();
  if (trimmed) {
    const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    try {
      cover = new URL(coverPath, normalized).href;
    } catch {
      cover = coverPath;
    }
  }
  return {
    name: 'pqc-radar-social-cover',
    transformIndexHtml: () => [
      { tag: 'meta', attrs: { property: 'og:image', content: cover } },
      { tag: 'meta', attrs: { name: 'twitter:image', content: cover } },
    ],
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), ['VITE_', 'PQC_', 'UPSTASH_', 'KV_']);
  const vercelHost = process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL;
  const siteUrl = env.VITE_SITE_URL || (vercelHost && `https://${vercelHost}`) || 'https://pqc.yanqing.li';
  return {
    plugins: [
      react(),
      tailwindcss(),
      localProbeApi(resolve(env.PQC_RANKING_DB || '.pqc-data/leaderboard.sqlite'), env),
      socialCover(siteUrl),
    ],
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (
              id.includes('/node_modules/react/') ||
              id.includes('/node_modules/react-dom/') ||
              id.includes('/node_modules/scheduler/')
            ) {
              return 'react-vendor';
            }
          },
        },
      },
    },
    server: { port: 5178 },
  };
});
