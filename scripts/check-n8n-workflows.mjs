#!/usr/bin/env node
// AI-5: lints n8n/ (the workflows, their summaries, the credential list and the image's node
// allowlist) against scripts/n8n-rules.mjs. CI runs:
//   node scripts/check-n8n-workflows.mjs
// Like check-repo-rules.mjs, no "am I the entry point?" test: a test that misses would end with
// exit 0 having checked nothing.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { checkN8n, nodesInclude } from './n8n-rules.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const dir = join(ROOT, 'n8n', 'workflows');

const workflows = [];
const summaries = {};
for (const name of readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
  const file = `n8n/workflows/${name}`;
  let json;
  try {
    json = JSON.parse(readFileSync(join(dir, name), 'utf8'));
  } catch (error) {
    json = error.message;
  }
  workflows.push({ file, json });
  const md = join(dir, name.replace(/\.json$/, '.md'));
  summaries[file] = existsSync(md) ? readFileSync(md, 'utf8') : null;
}

let manifest;
try {
  manifest = JSON.parse(readFileSync(join(ROOT, 'n8n', 'credentials.json'), 'utf8'));
} catch {
  manifest = null;
}

const violations = checkN8n({
  workflows,
  summaries,
  manifest,
  include: nodesInclude(readFileSync(join(ROOT, 'n8n', 'Dockerfile'), 'utf8')),
});
for (const v of violations) console.error(`${v.file}  ${v.why}`);
if (violations.length > 0) {
  console.error(`\n${violations.length} n8n rule violation(s)`);
  process.exit(1);
}
console.log(`n8n rules OK: ${workflows.length} workflow(s)`);
