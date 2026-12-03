import { readdirSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { describe, expect, it } from 'vitest';

// AI-19/27: the reverse of src/lib/crm/isolation.test.ts. The wall stays (wa, crm, leads and the
// screens never import src/lib/llm); this adds the one door on purpose: only src/lib/assist/run.ts
// reaches the LLM, only through `askLlm` and its types, and nothing under src/lib/assist imports the
// conversation or prospect internals (wa, crm, leads, docs) or the database client. What it reads is
// handed in, already narrowed. Every string literal of a file is read, as in the sibling tests.
const DIR = 'src/lib/assist';
const literals = (text: string) => [...text.matchAll(/(["'`])([^"'`\n]{1,200})\1/g)].map((m) => m[2]!);

function resolves(file: string, literal: string): string | undefined {
  const target = literal.startsWith('@/') ? posix.join('src', literal.slice(2)) : literal.startsWith('.') ? posix.join(posix.dirname(file), literal) : undefined;
  return target?.replace(/\.[mc]?[jt]sx?$/, '');
}
const reachesLlm = (file: string, literal: string) => {
  const r = resolves(file, literal) ?? '';
  return r.startsWith('src/lib/llm') || r.startsWith('src/lib/answer-trail');
};
const reachesInternals = (file: string, literal: string) => {
  const r = resolves(file, literal) ?? '';
  return ['src/lib/wa', 'src/lib/crm', 'src/lib/leads', 'src/lib/docs', 'src/lib/db', 'src/app/'].some((p) => r === p.replace(/[/]$/, '') || r.startsWith(p.endsWith('/') ? p : `${p}/`));
};

const files = readdirSync(join(process.cwd(), DIR))
  .filter((n) => /[.]tsx?$/.test(n) && !/[.]test[.]tsx?$/.test(n))
  .map((n) => `${DIR}/${n}`);
const read = (f: string) => readFileSync(join(process.cwd(), f), 'utf8');

describe('the assist door', () => {
  it('has files to look at', () => {
    expect(files).toEqual(expect.arrayContaining(['src/lib/assist/run.ts', 'src/lib/assist/grounding.ts', 'src/lib/assist/mask.ts', 'src/lib/assist/switches.ts', 'src/lib/assist/sales.ts']));
  });

  it('is the only code under src/lib/assist that reaches src/lib/llm, and only for askLlm and its types', () => {
    expect(files.filter((f) => literals(read(f)).some((l) => reachesLlm(f, l)))).toEqual(['src/lib/assist/run.ts']);
    const imports = [...read('src/lib/assist/run.ts').matchAll(/import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g)].filter((m) => reachesLlm('src/lib/assist/run.ts', m[2]!));
    expect(imports.map((m) => m[2])).toEqual(['@/lib/llm/call']);
    const names = imports.flatMap((m) => m[1]!.split(',').map((n) => n.trim().replace(/^type\s+/, '')));
    expect(names.filter((n) => n && !['askLlm', 'LlmFailure', 'LlmRequest', 'LlmResult', 'TrailContext'].includes(n))).toEqual([]);
  });

  it('imports nothing from the conversation, prospect, document or database internals', () => {
    expect(files.filter((f) => literals(read(f)).some((l) => reachesInternals(f, l)))).toEqual([]);
  });

  it('is imported by none of wa, crm, leads, docs (they stay no-LLM by construction)', () => {
    const dirs = ['src/lib/wa', 'src/lib/crm', 'src/lib/leads', 'src/lib/docs'];
    const walk = (dir: string): string[] =>
      readdirSync(join(process.cwd(), dir), { withFileTypes: true }).flatMap((e) => {
        const path = `${dir}/${e.name}`;
        return e.isDirectory() ? walk(path) : /[.]tsx?$/.test(e.name) && !/[.]test[.]tsx?$/.test(e.name) ? [path] : [];
      });
    const offenders = dirs.flatMap(walk).filter((f) => literals(read(f)).some((l) => (resolves(f, l) ?? '').startsWith(DIR)));
    expect(offenders).toEqual([]);
  });

  it('is handed a conversation only by src/app/asisten: the CS and Sales screens import its switch, never the door (the Kepala Tim question hands it app-counted facts, no conversation)', () => {
    const walk = (dir: string): string[] =>
      readdirSync(join(process.cwd(), dir), { withFileTypes: true }).flatMap((e) => {
        const path = `${dir}/${e.name}`;
        return e.isDirectory() ? walk(path) : /[.]tsx?$/.test(e.name) && !/[.]test[.]tsx?$/.test(e.name) ? [path] : [];
      });
    const importsDoor = (f: string) => literals(read(f)).some((l) => ['src/lib/assist/run', 'src/lib/assist/grounding', 'src/lib/assist/mask'].includes(resolves(f, l) ?? ''));
    expect(['src/app/cs', 'src/app/calon-mitra'].flatMap(walk).filter(importsDoor)).toEqual([]);
    expect(walk('src/app').filter(importsDoor).filter((f) => !f.startsWith('src/app/asisten/')).filter((f) => f !== 'src/app/tim-ai/kepala-tim-action.ts')).toEqual([]);
  });

  it('sees every way of writing such an import', () => {
    for (const form of ['@/lib/llm/call', '../llm/keys', '@/lib/llm-guard.ts']) expect(reachesLlm('src/lib/assist/x.ts', form) || (resolves('src/lib/assist/x.ts', form) ?? '').startsWith('src/lib/llm-guard'), form).toBe(true);
    for (const form of ['@/lib/wa/cs', '../crm/service', './../leads/config', '@/lib/db']) expect(reachesInternals('src/lib/assist/x.ts', form), form).toBe(true);
    for (const form of ['@/lib/content/rules', './mask', 'node:path']) expect(reachesInternals('src/lib/assist/x.ts', form) || reachesLlm('src/lib/assist/x.ts', form), form).toBe(false);
  });
});
