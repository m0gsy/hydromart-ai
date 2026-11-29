import { readdirSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { describe, expect, it } from 'vitest';

// AI-30: the claims registry, the content calendar and the ad variants (src/lib/ads) are brand data. Nothing under them may reach
// a calon mitra's or a customer's data (src/lib/crm), and the vendors' door is one name only:
// `askLlm` of src/lib/llm/call (never runLlm, the ledgers, or a vendor module). Like
// src/lib/crm/isolation.test.ts, every string literal of a file is read, so an alias, a ../ path or
// an extension does not slip by.
const DIRS = ['src/lib/ads', 'src/lib/claims', 'src/lib/content', 'src/app/klaim', 'src/app/konten', 'src/lib/site', 'src/app/kelola-situs'];
const literals = (text: string) => [...text.matchAll(/(["'`])([^"'`\n]{1,200})\1/g)].map((m) => m[2]!);

function resolves(file: string, literal: string): string | undefined {
  const target = literal.startsWith('@/') ? posix.join('src', literal.slice(2)) : literal.startsWith('.') ? posix.join(posix.dirname(file), literal) : undefined;
  return target?.replace(/\.[mc]?[jt]sx?$/, '');
}
const reachesCrm = (file: string, literal: string) => (resolves(file, literal) ?? '').startsWith('src/lib/crm');
const reachesVendors = (file: string, literal: string) => {
  const r = resolves(file, literal) ?? '';
  return (r.startsWith('src/lib/llm') && r !== 'src/lib/llm/call') || r.startsWith('src/lib/llm-guard') || r.startsWith('src/lib/answer-trail');
};

function sources(dir: string): string[] {
  return readdirSync(join(process.cwd(), dir), { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}
const files = DIRS.flatMap(sources);
const read = (f: string) => readFileSync(join(process.cwd(), f), 'utf8');

describe('claims and content stay away from calon mitra data and from the vendors', () => {
  it('has files to look at', () => {
    expect(files).toEqual(expect.arrayContaining(['src/lib/ads/service.ts', 'src/lib/ads/agent.ts', 'src/lib/ads/draft.ts', 'src/lib/claims/service.ts', 'src/lib/content/plan.ts', 'src/lib/content/draft.ts', 'src/app/konten/page.tsx', 'src/app/klaim/page.tsx', 'src/lib/site/service.ts', 'src/app/kelola-situs/page.tsx']));
  });

  it('imports nothing from src/lib/crm', () => {
    expect(files.filter((f) => literals(read(f)).some((l) => reachesCrm(f, l)))).toEqual([]);
  });

  it('reaches the LLM only through src/lib/llm/call, and only for askLlm', () => {
    expect(files.filter((f) => literals(read(f)).some((l) => reachesVendors(f, l)))).toEqual([]);
    const names = files.flatMap((f) => [...read(f).matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]@\/lib\/llm\/call['"]/g)].flatMap((m) => m[1]!.split(',').map((n) => n.trim().replace(/^type\s+/, ''))));
    expect(names.filter((n) => n && n !== 'askLlm' && n !== 'LlmFailure')).toEqual([]);
  });

  it('sees every way of writing such an import', () => {
    for (const form of ['@/lib/crm/service', '../crm/queries.ts', './../crm/phone']) expect(reachesCrm('src/lib/content/x.ts', form), form).toBe(true);
    for (const form of ['@/lib/llm/' + 'prov' + 'iders', '../llm/keys', '@/lib/llm-guard', '../answer-trail']) expect(reachesVendors('src/lib/content/x.ts', form), form).toBe(true);
    for (const form of ['@/lib/llm/call', '@/lib/leads/config', 'node:path']) expect(reachesVendors('src/lib/content/x.ts', form), form).toBe(false);
  });
});
