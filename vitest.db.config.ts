import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// The database tests (npm run test:db): real Postgres, a fresh database per file, run one
// file at a time so their CREATE DATABASE and migrations never race each other.
export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  test: {
    environment: 'node',
    setupFiles: ['./vitest.setup.ts'],
    include: ['test/db/**/*.db.test.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
  },
});
