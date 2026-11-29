import { readdirSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { describe, expect, it } from 'vitest';

// AI-20: the Google adapter and its jobs are brand data. Nothing under src/lib/gbp may reach a calon mitra's or a
// customer's data (src/lib/crm) or the WhatsApp code (src/lib/wa). Every string literal is read, so an alias, a
// ../ path or an extension does not slip by (the same reading as src/lib/content/isolation.test.ts).
const literals = (text: string) => [...text.matchAll(/(["'`])([^"'`\n]{1,200})\1/g)].map((m) => m[2]!);
const resolves = (file: string, literal: string) => {
  const target = literal.startsWith('@/') ? posix.join('src', literal.slice(2)) : literal.startsWith('.') ? posix.join(posix.dirname(file), literal) : '';
  return target.replace(/\.[mc]?[jt]sx?$/, '');
};
const forbidden = (file: string, literal: string) => /^src\/lib\/(crm|wa)(\/|$)/.test(resolves(file, literal));
const files = readdirSync(join(process.cwd(), 'src/lib/gbp')).filter((n) => /\.tsx?$/.test(n) && !/\.test\.tsx?$/.test(n)).map((n) => `src/lib/gbp/${n}`);

describe('src/lib/gbp stays away from crm and wa', () => {
  it('has files to look at', () => {
    expect(files).toEqual(expect.arrayContaining(['src/lib/gbp/client.ts', 'src/lib/gbp/sync.ts', 'src/lib/gbp/admin.ts']));
  });

  it('imports neither', () => {
    expect(files.filter((f) => literals(readFileSync(join(process.cwd(), f), 'utf8')).some((l) => forbidden(f, l)))).toEqual([]);
  });

  it('sees every way of writing such an import', () => {
    for (const form of ['@/lib/crm/service', '../wa/send', './../crm/phone.ts']) expect(forbidden('src/lib/gbp/x.ts', form), form).toBe(true);
    for (const form of ['@/lib/content/rules', './checks', 'node:path']) expect(forbidden('src/lib/gbp/x.ts', form), form).toBe(false);
  });
});
