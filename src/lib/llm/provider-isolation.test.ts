import { readdirSync, readFileSync } from 'node:fs';
import { join, posix, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

// AI-8: every call to a vendor goes through call.ts, so through llm-guard (kill switches, the
// monthly cap, the answer trail). The files are read as text and every string literal is looked
// at, whatever statement it sits in (import, export from, import(), require(), import = require()),
// so nothing slips by through a path alias, a ../ path or a file extension. A module name built at
// run time cannot be seen here; the vendor hosts are held to providers.ts as text too.
const ROOT = process.cwd();
const SKIP = new Set(['node_modules', '.next', '.git', 'generated', '.claude', 'coverage']);
const SOURCE = /\.(?:[mc]?[jt]sx?|json)$/;

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (SKIP.has(entry.name)) return [];
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return files(path);
    return SOURCE.test(entry.name) && entry.name !== 'package-lock.json' ? [path] : [];
  });
}

const sources = files(ROOT).map((path) => ({
  path: relative(ROOT, path).split(sep).join('/'),
  text: readFileSync(path, 'utf8'),
}));
const isTest = (path: string) => /\.test\.[mc]?[jt]sx?$/.test(path);
/** Every quoted string of a file that is short enough to be a module name or a path. */
const literals = (text: string) => [...text.matchAll(/(["'`])([^"'`\n]{1,200})\1/g)].map((m) => m[2]!);

const PROVIDERS = 'src/lib/llm/providers';
/** What a literal names, as a path from the repo root without its extension. */
function resolves(file: string, literal: string): string | undefined {
  const target = literal.startsWith('@/')
    ? posix.join('src', literal.slice(2))
    : literal.startsWith('.')
      ? posix.join(posix.dirname(file), literal)
      : undefined;
  return target?.replace(/\.[mc]?[jt]sx?$/, '');
}

const providersImporters = sources
  .filter((s) => literals(s.text).some((lit) => resolves(s.path, lit) === PROVIDERS))
  .map((s) => s.path);

describe('the guard is the only way to a vendor', () => {
  it('lets only call.ts (and its tests) reach providers.ts, by any statement and any path', () => {
    // src/app/providers.tsx is another file of the same name and resolves elsewhere.
    expect(providersImporters.filter((p) => !['src/lib/llm/call.ts', 'src/lib/llm/providers.test.ts', 'src/lib/llm/provider-isolation.test.ts'].includes(p))).toEqual([]);
    expect(providersImporters).toContain('src/lib/llm/call.ts');
  });

  it('sees every way of writing that path', () => {
    const forms = ['./providers', './providers.ts', './providers.js', '../llm/providers', '../../lib/llm/providers.mjs', '@/lib/llm/providers'];
    const seen = forms.map((form) => resolves('src/lib/llm/x.ts', form));
    expect(seen.slice(0, 3)).toEqual([PROVIDERS, PROVIDERS, PROVIDERS]);
    expect(seen[3]).toBe(PROVIDERS);
    expect(seen[5]).toBe(PROVIDERS);
    expect(resolves('src/lib/llm/x.ts', '../../lib/llm/providers.mjs')).toBe(PROVIDERS);
    expect(resolves('src/app/layout.tsx', './providers')).toBe('src/app/providers');
  });

  it('keeps every vendor host in providers.ts', () => {
    const hosts = /api\.anthropic\.com|api\.openai\.com|generativelanguage\.googleapis\.com/;
    expect(sources.filter((s) => hosts.test(s.text) && !isTest(s.path) && !['src/lib/llm/providers.ts', 'vitest.setup.ts'].includes(s.path)).map((s) => s.path)).toEqual([]);
  });

  it('keeps every other way to the network out of the code, so that nothing can go round the guard', () => {
    const named = (text: string) =>
      [...text.matchAll(/\b(?:from|import|require)\s*\(?\s*["'`]([^"'`\n]{1,200})["'`]/g)].map((m) => m[1]!);
    const clients = (lit: string) =>
      ['undici', 'node:https', 'node:http', 'https', 'http', 'openai', '@google/genai'].includes(lit) ||
      lit.startsWith('@anthropic-ai/');
    // scripts/n8n-e2e/mock.mjs serves a local mock n8n for the e2e run: no vendor, no client. scripts/video-e2e/upload.mjs
    // (AI-18b, CI only) serves mock signing keys and team access, and calls the app it runs next to on localhost.
    // test/db/ai18d-render.db.test.ts (AI-18d, CI only) serves a stand-in render worker on 127.0.0.1: no vendor, no client.
    // src/lib/video/worker-http.ts (AI-18d) posts a render job to the worker on the private network over plain http, refusing
    // any other scheme: the global fetch gives up after 300 s waiting for an answer's headers, and a render takes up to 12 minutes.
    // Its test serves a stand-in worker on 127.0.0.1. render/server.mjs (AI-18e) is that worker: it serves POST /render on the
    // private network and makes no request of its own (Chromium may load only the web's page, ffmpeg reads the volume).
    // scripts/video-e2e/chromium-check.mjs (AI-18e, CI only) serves a page and a listener on the loopback of a container with
    // no network, to prove the worker's Chromium reaches nothing past the page: no vendor, no client.
    const allowed = new Set([
      'src/lib/llm/providers.ts',
      'scripts/n8n-e2e/mock.mjs',
      'scripts/video-e2e/upload.mjs',
      'test/db/ai18d-render.db.test.ts',
      'src/lib/llm/provider-isolation.test.ts',
      'src/lib/video/worker-http.ts',
      'src/lib/video/worker-http.test.ts',
      'render/server.mjs',
      'scripts/video-e2e/chromium-check.mjs',
    ]);
    expect(sources.filter((s) => !allowed.has(s.path) && named(s.text).some(clients)).map((s) => s.path)).toEqual([]);
    // The worker's transport may never grow another way out (TLS, undici): node:http and the stream adapter only.
    expect(named(sources.find((s) => s.path === 'src/lib/video/worker-http.ts')?.text ?? '').sort()).toEqual(['node:http', 'node:stream']);
    // The worker serves and never calls out: every module it loads, word for word, node:http (its server) the one client
    // among them and puppeteer-core the browser it drives (its other files are not on the list).
    expect(named(sources.find((s) => s.path === 'render/server.mjs')?.text ?? '').sort()).toEqual(['./contract.mjs', './graph.mjs', 'node:child_process', 'node:crypto', 'node:fs/promises', 'node:http', 'node:path', 'node:url', 'puppeteer-core']);
    // The check serves and never calls out: node:http for its two servers, node:url to load the worker it checks.
    expect(named(sources.find((s) => s.path === 'scripts/video-e2e/chromium-check.mjs')?.text ?? '').sort()).toEqual(['node:http', 'node:url']);
  });

  it('lets only call.ts, the live evaluation and tests use runLlm, budgetLedger and guardLedger', () => {
    const bypass = /\b(?:runLlm|budgetLedger|guardLedger)\b/;
    // src/lib/assistants/test-fixtures.ts is the assistants' tests' stand-in over runLlm (never imported by the app).
    const allowed = (p: string) => isTest(p) || ['src/lib/llm/call.ts', 'src/lib/llm/eval.live.ts', 'src/lib/assistants/test-fixtures.ts'].includes(p);
    expect(sources.filter((s) => bypass.test(s.text) && !allowed(s.path)).map((s) => s.path)).toEqual([]);
  });

  it('keeps the evaluation harness off the providers and off runLlm', () => {
    const harness = sources.find((s) => s.path === 'src/lib/llm/eval.ts');
    expect(harness?.text).not.toMatch(/providers|runLlm|budgetLedger/);
  });

  it('lets a test replace the global fetch only where it does so with a stand-in that reaches no vendor', () => {
    // Replacing fetch takes the vendor block of vitest.setup.ts with it, so each such file is
    // named here, and the vendor-host rule above still holds for them.
    const replaces = /stubGlobal\(\s*['"]fetch['"]|(?:globalThis|global|window|self)\.fetch\s*=[^=]/;
    const allowed = new Set([
      'vitest.setup.ts',
      'src/lib/llm/vendor-block.test.ts',
      'src/lib/llm/provider-isolation.test.ts',
      'src/app/masuk/kode/code-step.test.ts',
      'src/app/masuk/sign-in.test.ts',
      'src/app/read-pages.test.tsx',
      'src/app/ringkasan/pages.test.tsx',
      'src/app/asisten/pages.test.tsx',
      'src/app/wilayah/pages.test.tsx',
      'src/components/shell.test.tsx',
      'src/site/script.run.test.ts',
      'src/app/video/[id]/clip-client.test.tsx',
    ]);
    expect(sources.filter((s) => replaces.test(s.text) && !allowed.has(s.path)).map((s) => s.path)).toEqual([]);
  });
});
