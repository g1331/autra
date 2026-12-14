import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/perf/**/*.mjs'],
    setupFiles: ['tests/setup.mjs'],
    testTimeout: 120_000,
  },
});
