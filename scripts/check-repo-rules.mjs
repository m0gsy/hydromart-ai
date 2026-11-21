#!/usr/bin/env node
// The repository's text rules (Plan Eksekusi, "Aturan anti AI-slop"; PR AI-1). CI runs:
//   node scripts/check-repo-rules.mjs
//
// The rules are in repo-rules.mjs. This file is only the walk over the repository, and it
// has no "am I the entry point?" test: such a test that misses (a symlink, another way of
// starting node) would end the run with exit 0 having scanned nothing.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { BINARY, scan } from './repo-rules.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

// Tracked plus new-but-not-ignored, so a local run sees a file before it is added.
const paths = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], {
  cwd: ROOT,
  encoding: 'utf8',
})
  .split('\0')
  .filter((f) => f && !BINARY.test(f) && f !== 'package-lock.json');

const violations = [];
let files = 0;
for (const path of paths) {
  let text;
  try {
    text = readFileSync(resolve(ROOT, path), 'utf8');
  } catch {
    continue; // listed by git, deleted in the working tree
  }
  if (text.includes('\0')) continue;
  files += 1;
  violations.push(...scan(path, text));
}

for (const v of violations) console.error(`${v.path}:${v.line}  ${v.rule}  ${v.why}`);
if (violations.length > 0) {
  console.error(`\nrepo rules: ${violations.length} violation(s) in ${files} file(s)`);
  process.exit(1);
}
if (files === 0) {
  console.error('repo rules: no file was scanned, so nothing was checked');
  process.exit(1);
}
console.log(`repo rules OK: ${files} file(s), no emoji, long dash, forbidden secret or style`);
