import { readdirSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { describe, expect, it } from 'vitest';

// AI-30: the competitor register is brand data. Nothing under it may reach a calon mitra's or a
// customer's data (src/lib/crm), nothing may fetch another site, and the vendors' door is `askLlm`
// of src/lib/llm/call only. Every string literal of a file is read, as in src/lib/content/isolation.test.ts.
const DIRS = ['src/lib/competitors', 'src/app/pesaing'];
const literals = (text: string) => [...text.matchAll(/(["'`])([^"'`\n]{1,200})\1/g)].map((m) => m[2]!);
const resolves = (file: string, literal: string): string | undefined => {
  const target = literal.startsWith('@/') ? posix.join('src', literal.slice(2)) : literal.startsWith('.') ? posix.join(posix.dirname(file), literal) : undefined;
  return target?.replace(/\.[mc]?[jt]sx?$/, '');
};
const sources = (dir: string): string[] =>
  readdirSync(join(process.cwd(), dir), { withFileTypes: true }).flatMap((e) => {
    const path = `${dir}/${e.name}`;
    return e.isDirectory() ? sources(path) : /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [path] : [];
  });
const files = DIRS.flatMap(sources);
const read = (f: string) => readFileSync(join(process.cwd(), f), 'utf8');

describe('the competitor watch stays public, aggregate and staff-entered', () => {
  it('has files to look at', () => {
    expect(files).toEqual(expect.arrayContaining(['src/lib/competitors/summary.ts', 'src/lib/competitors/service.ts', 'src/app/pesaing/page.tsx']));
  });

  it('imports nothing from src/lib/crm', () => {
    expect(files.filter((f) => literals(read(f)).some((l) => (resolves(f, l) ?? '').startsWith('src/lib/crm')))).toEqual([]);
  });

  it('reaches the LLM only through src/lib/llm/call, and only for askLlm', () => {
    const vendors = (f: string, l: string) => {
      const r = resolves(f, l) ?? '';
      return (r.startsWith('src/lib/llm') && r !== 'src/lib/llm/call' && r !== 'src/lib/llm/numbers' && r !== 'src/lib/llm/privacy') || r.startsWith('src/lib/llm-guard') || r.startsWith('src/lib/answer-trail');
    };
    expect(files.filter((f) => literals(read(f)).some((l) => vendors(f, l)))).toEqual([]);
    const names = files.flatMap((f) => [...read(f).matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]@\/lib\/llm\/call['"]/g)].flatMap((m) => m[1]!.split(',').map((n) => n.trim())));
    expect(names.filter((n) => n && n !== 'askLlm')).toEqual([]);
  });

  it('fetches nothing from another site: no fetch, no HTTP client, no map or search service', () => {
    const hits = files.filter((f) => /\bfetch\s*\(|\bhttps?\.request|axios|node:https?\b|googleapis|places\.googleapis/i.test(read(f)));
    expect(hits).toEqual([]);
  });
});
