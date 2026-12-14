import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/**
 * Feedback filed from the table names the build it came from (ADR-044), so the
 * version has to move on its own. The release job advances the version in the
 * changelog; the SHA still identifies the exact build that sent the report.
 */
function appVersion(): string {
  const pkg = JSON.parse(readFileSync(r('./package.json'), 'utf8')) as { version?: string };
  let base = pkg.version ?? '0.0.0';
  try {
    const changelog = JSON.parse(readFileSync(r('./public/changelog.json'), 'utf8')) as { version?: string }[];
    const latest = changelog[0]?.version?.split('+')[0];
    if (latest && /^\d+\.\d+\.\d+$/.test(latest)) base = latest;
  } catch {
    /* First build or malformed history: the package version remains a safe fallback. */
  }
  const sha =
    process.env.GITHUB_SHA?.slice(0, 7) ??
    process.env.CF_PAGES_COMMIT_SHA?.slice(0, 7) ??
    (() => {
      try {
        return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
          .toString()
          .trim();
      } catch {
        return '';
      }
    })();
  return sha ? `${base}+${sha}` : base;
}

/**
 * The engine and the bots are consumed as SOURCE through the same aliases the
 * test runner uses (vitest.config.ts) — one resolution story for tests, the
 * headless sim and the app. `worker.format: 'es'` is what makes
 * `new Worker(new URL(...), { type: 'module' })` legal in the build.
 */
export default defineConfig(({ mode }) => ({
  plugins: [react()],
  clearScreen: false,
  define: { __APP_VERSION__: JSON.stringify(appVersion()) },
  resolve: {
    alias: {
      '@mtg-runner/engine': r('../../packages/engine/src/index.ts'),
      '@mtg-runner/ai': r('../../packages/ai/src/index.ts'),
      '@mtg-runner/host': r('../../packages/host/src/index.ts'),
      // The decklist parser is the only browser-safe piece of the cards
      // package (the index pulls in node:sqlite); listed first so the bare
      // alias below doesn't swallow the subpath.
      '@mtg-runner/cards/decklist': r('../../packages/cards/src/decklist.ts'),
      '@mtg-runner/cards': r('../../packages/cards/src/index.ts'),
    },
  },
  worker: { format: 'es' },
  server: {
    port: 1420,
    strictPort: true,
    // the aliases above point outside apps/desktop
    fs: { allow: ['../..'] },
    proxy: {
      // Same-origin edge proxy (mirrors repo-root Pages Function `functions/api/edge`).
      // Carries POST /feedback too, so `pnpm dev` needs `wrangler dev` to file reports.
      '/api/edge': {
        // a second local edge (another session's on :8787) is reached with VITE_EDGE_URL, as the WebSocket is
        target: loadEnv(mode, r('.'), 'VITE_EDGE_URL').VITE_EDGE_URL || 'http://127.0.0.1:8787',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/edge/, ''),
      },
    },
  },
}));
