import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/**
 * The engine and the bots are consumed as SOURCE through the same aliases the
 * test runner uses (vitest.config.ts) — one resolution story for tests, the
 * headless sim and the app. `worker.format: 'es'` is what makes
 * `new Worker(new URL(...), { type: 'module' })` legal in the build.
 */
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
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
    // Discord webhooks reject browser CORS; proxy keeps `pnpm dev` able to send
    // feedback the same way Tauri does via plugin-http.
    proxy: {
      '/__discord_webhook': {
        target: 'https://discord.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/__discord_webhook/, '/api/webhooks'),
      },
      // Same-origin edge proxy (mirrors repo-root Pages Function `functions/api/edge`).
      '/api/edge': {
        target: 'http://127.0.0.1:8787',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/edge/, ''),
      },
    },
  },
});
