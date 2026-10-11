import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@mtg-runner/engine': r('./packages/engine/src/index.ts'),
      '@mtg-runner/ai': r('./packages/ai/src/index.ts'),
      '@mtg-runner/host': r('./packages/host/src/index.ts'),
      '@mtg-runner/cards/decklist': r('./packages/cards/src/decklist.ts'),
      '@mtg-runner/cards': r('./packages/cards/src/index.ts'),
    },
  },
  // `vite.config.ts` injects the real build version; tests get a stable stand-in.
  define: { __APP_VERSION__: JSON.stringify('0.0.0+test') },
  test: {
    include: ['packages/*/test/**/*.test.ts', 'apps/*/test/**/*.test.ts', 'scripts/**/*.test.ts'],
  },
});
