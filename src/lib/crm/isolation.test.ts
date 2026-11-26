import { readdirSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { describe, expect, it } from 'vitest';

// AI-13: what a calon mitra's name, notes, reasons and phone numbers say is personal data and
// never reaches an LLM. The simplest guarantee is structural: nothing under src/lib/crm may
// import anything under src/lib/llm (the vendors' only door, llm-guard included). Like
// provider-isolation.test.ts, every string literal of a file is looked at, whatever statement it
// sits in, so a path alias, a ../ path or a file extension does not slip by.
const DIR = 'src/lib/crm';
const literals = (text: string) => [...text.matchAll(/(["'`])([^"'`\n]{1,200})\1/g)].map((m) => m[2]!);

/** What a literal names, as a path from the repo root without its extension. */
function resolves(file: string, literal: string): string | undefined {
  const target = literal.startsWith('@/')
    ? posix.join('src', literal.slice(2))
    : literal.startsWith('.')
      ? posix.join(posix.dirname(file), literal)
      : undefined;
  return target?.replace(/\.[mc]?[jt]sx?$/, '');
}
const reachesLlm = (file: string, literal: string) => (resolves(file, literal) ?? '').startsWith('src/lib/llm');

const files = readdirSync(join(process.cwd(), DIR)).filter((f) => /\.ts$/.test(f) && !f.endsWith('.test.ts'));

describe('calon mitra data stays away from the LLM', () => {
  it('has files to look at', () => {
    expect(files).toEqual(expect.arrayContaining(['service.ts', 'access.ts', 'purge.ts']));
  });

  it('imports nothing from src/lib/llm in any non-test file of src/lib/crm', () => {
    const offenders = files.filter((f) =>
      literals(readFileSync(join(process.cwd(), DIR, f), 'utf8')).some((lit) => reachesLlm(`${DIR}/${f}`, lit)),
    );
    expect(offenders).toEqual([]);
  });

  it('sees every way of writing such an import', () => {
    for (const form of ['@/lib/llm/call', '@/lib/llm-guard', '../llm/call.ts', '../llm-guard', './../llm/privacy.mjs']) {
      expect(reachesLlm(`${DIR}/x.ts`, form), form).toBe(true);
    }
    for (const form of ['@/lib/legal-entity-scope', './phone', '../read/format', 'node:path']) {
      expect(reachesLlm(`${DIR}/x.ts`, form), form).toBe(false);
    }
  });
});
