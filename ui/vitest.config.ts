import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    maxWorkers: Math.min(4, globalThis.navigator?.hardwareConcurrency ?? 4),
    testTimeout: 15_000,
    include: ['tests/**/*.test.{ts,mjs}'],
    setupFiles: ['tests/setup.mjs'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      reporter: ['text', 'html', 'json', 'json-summary', 'lcov'],
      reportsDirectory: '../build/coverage/ui',
      reportOnFailure: true,
    },
  },
});
