import { readdirSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { describe, expect, it } from 'vitest';

// AI-13: what a calon mitra's name, notes, reasons and phone numbers say is personal data and
// never reaches an LLM. The simplest guarantee is structural: nothing under src/lib/crm or
// src/app/calon-mitra (the screens) may import anything under src/lib/llm (the vendors' only
// door, llm-guard included). Like provider-isolation.test.ts, every string literal of a file is
// looked at, whatever statement it sits in, so a path alias, a ../ path or a file extension does
// not slip by.
const DIRS = ['src/lib/crm', 'src/app/calon-mitra', 'src/lib/leads', 'src/app/daftar-mitra', 'src/app/api/public', 'src/lib/wa', 'src/app/api/ingress/wa', 'src/app/api/ingress/wa3', 'src/app/cs', 'src/app/api/internal/n8n/ai-cs-sla', 'src/lib/docs', 'src/app/dokumen', 'src/app/dok', 'src/lib/upsell'];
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

/** Every non-test source file under a directory, as repo-relative paths. */
function sources(dir: string): string[] {
  return readdirSync(join(process.cwd(), dir), { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}
const files = DIRS.flatMap(sources);

describe('calon mitra data stays away from the LLM', () => {
  it('has files to look at, in the domain and in the screens', () => {
    expect(files).toEqual(
      expect.arrayContaining(['src/lib/crm/service.ts', 'src/lib/crm/access.ts', 'src/lib/crm/purge.ts', 'src/app/calon-mitra/page.tsx', 'src/app/calon-mitra/actions.ts']),
    );
  });

  it('imports nothing from src/lib/llm in any non-test file of either directory', () => {
    const offenders = files.filter((f) => literals(readFileSync(join(process.cwd(), f), 'utf8')).some((lit) => reachesLlm(f, lit)));
    expect(offenders).toEqual([]);
  });

  it('sees every way of writing such an import', () => {
    for (const form of ['@/lib/llm/call', '@/lib/llm-guard', '../llm/call.ts', '../llm-guard', './../llm/privacy.mjs']) {
      expect(reachesLlm('src/lib/crm/x.ts', form), form).toBe(true);
    }
    expect(reachesLlm('src/app/calon-mitra/x.tsx', '../../lib/llm/call')).toBe(true);
    for (const form of ['@/lib/legal-entity-scope', './phone', '../read/format', 'node:path']) {
      expect(reachesLlm('src/lib/crm/x.ts', form), form).toBe(false);
    }
  });
});
