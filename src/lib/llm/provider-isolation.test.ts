import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

// AI-8: every call to a vendor goes through call.ts, so through llm-guard (kill switches, the
// monthly cap, the answer trail). Read as text, so that nothing slips by through a path alias.
const SRC = join(process.cwd(), 'src');

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return files(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

const sources = files(SRC).map((path) => ({
  path: relative(SRC, path).split(sep).join('/'),
  text: readFileSync(path, 'utf8'),
}));
const isTest = (path: string) => /\.test\.tsx?$/.test(path);
const importing = (pattern: RegExp, allowed: (path: string) => boolean) =>
  sources.filter((s) => pattern.test(s.text) && !allowed(s.path)).map((s) => s.path);

describe('the guard is the only way to a vendor', () => {
  it('lets only call.ts (and tests) import the providers', () => {
    // import ... from './providers' or '@/lib/llm/providers', type imports aside
    const value = /^import\s+(?!type\b)[^;]*?from\s+['"](?:\.\/|@\/lib\/llm\/)providers['"]/m;
    // (app/providers.tsx is another file of the same name: only modules beside it can mean this one)
    const mine = (p: string) => !p.startsWith('lib/llm/') && !sources.find((s) => s.path === p)?.text.includes('@/lib/llm/providers');
    expect(importing(value, (p) => isTest(p) || p === 'lib/llm/call.ts' || mine(p))).toEqual([]);
  });

  it('keeps every vendor host in providers.ts', () => {
    const hosts = /api\.anthropic\.com|api\.openai\.com|generativelanguage\.googleapis\.com/;
    expect(importing(hosts, (p) => isTest(p) || p === 'lib/llm/providers.ts')).toEqual([]);
  });

  it('lets only call.ts, the live evaluation and tests use runLlm and budgetLedger', () => {
    const bypass = /\b(?:runLlm|budgetLedger|guardLedger)\b/;
    expect(importing(bypass, (p) => isTest(p) || p === 'lib/llm/call.ts' || p === 'lib/llm/eval.live.ts')).toEqual([]);
  });

  it('keeps the evaluation harness off the providers and off runLlm', () => {
    const eval_ = sources.find((s) => s.path === 'lib/llm/eval.ts');
    expect(eval_?.text).not.toMatch(/providers|runLlm|budgetLedger/);
  });
});
