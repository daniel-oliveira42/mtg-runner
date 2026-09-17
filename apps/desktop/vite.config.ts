import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/**
 * Feedback filed from the table names the build it came from (ADR-044), so the
 * version has to move on its own — a hand-bumped constant reported `0.0.1` for
 * every report ever sent.
 */
function appVersion(): string {
  const pkg = JSON.parse(readFileSync(r('./package.json'), 'utf8')) as { version?: string };
  const base = pkg.version ?? '0.0.0';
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
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  define: { __APP_VERSION__: JSON.stringify(appVersion()) },
  resolve: {
    alias: {
      '@mtg-runner/engine': r('../../packages/engine/src/index.ts'),
      '@mtg-runner/ai': r('../../packages/ai/src/index.ts'),
      '@mtg-runner/host': r('../../packages/host/src/index.ts'),
      '@mtg-runner/cards': r('../../packages/cards/src/index.ts'),
    },
  },
  worker: { format: 'es' },
  server: {
    port: 1420,
    strictPort: true,
    // the aliases above point outside apps/desktop
    fs: { allow: ['../..'] },
    // Cargo writes locked .exe under src-tauri/target; watching them on
    // Windows kills the Vite beforeDevCommand with EBUSY (Tauri docs).
    watch: { ignored: ['**/src-tauri/**'] },
    proxy: {
      // Same-origin edge proxy (mirrors repo-root Pages Function `functions/api/edge`).
      // Carries POST /feedback too, so `pnpm dev` needs `wrangler dev` to file reports.
      '/api/edge': {
        target: 'http://127.0.0.1:8787',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/edge/, ''),
      },
    },
  },
});
