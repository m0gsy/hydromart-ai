import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const APP = fileURLToPath(new URL('../../app', import.meta.url));

function pages(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return pages(path);
    return entry.name === 'page.tsx' ? [path] : [];
  });
}

describe('pages behind the sign-in', () => {
  // A page that redirects before it reads a cookie looks static to `next build`, which then
  // prerenders whatever the build machine's environment produced: with no sign-in addresses
  // there, "not set up", for good.
  it('are rendered per request', () => {
    const guarded = pages(APP).filter((path) => /requireSession\(|cookies\(\)/.test(readFileSync(path, 'utf8')));
    expect(guarded.length).toBeGreaterThan(0);
    const staticOnes = guarded.filter(
      (path) => !readFileSync(path, 'utf8').includes("export const dynamic = 'force-dynamic';"),
    );
    expect(staticOnes.map((path) => relative(APP, path))).toEqual([]);
  });
});
