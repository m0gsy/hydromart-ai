// The migration job image installs the Prisma CLI from tools/migrate, with its own lockfile so
// every package under it is pinned. That CLI must be the very version the app generates its
// client with, or a migration could be applied by a different engine than the one tested.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));

describe('tools/migrate', () => {
  it('pins the same Prisma as the app, exactly, in its manifest and its lockfile', () => {
    const app = read('package.json').devDependencies.prisma;
    expect(app).toMatch(/^\d+\.\d+\.\d+$/);
    expect(read('tools/migrate/package.json').dependencies.prisma).toBe(app);
    expect(read('tools/migrate/package-lock.json').packages['node_modules/prisma'].version).toBe(app);
  });
});
