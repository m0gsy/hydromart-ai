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

  // Prisma pins packages with known holes (effect, mysql2). An override in the app's manifest does not
  // reach this lockfile, so on 2026-12-30 the app was patched and this image was not.
  it('carries the same security overrides as the app for the packages it installs', () => {
    const { packages } = read('tools/migrate/package-lock.json');
    const overrides = Object.entries(read('package.json').overrides).filter(([name]) => packages[`node_modules/${name}`]);
    expect(overrides.map(([name]) => name)).toEqual(expect.arrayContaining(['effect', 'mysql2']));
    for (const [name, version] of overrides) {
      expect(read('tools/migrate/package.json').overrides?.[name], name).toBe(version);
      expect(packages[`node_modules/${name}`].version, name).toBe(version);
    }
  });
});
