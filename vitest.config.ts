import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@mtg-runner/engine': r('./packages/engine/src/index.ts'),
      '@mtg-runner/ai': r('./packages/ai/src/index.ts'),
      '@mtg-runner/host': r('./packages/host/src/index.ts'),
      '@mtg-runner/cards': r('./packages/cards/src/index.ts'),
    },
  },
  test: {
    include: ['packages/*/test/**/*.test.ts', 'apps/*/test/**/*.test.ts'],
  },
});
