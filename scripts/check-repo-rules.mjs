#!/usr/bin/env node
// The repository's text rules (Plan Eksekusi, "Aturan anti AI-slop"; PR AI-1). CI runs:
//   node scripts/check-repo-rules.mjs
//
// Nothing in the repository may contain what this forbids, this file and its test included,
// so every pattern below is spelled with escapes or assembled from parts. A rule that needed
// an exception for its own definition would teach the codebase that exceptions are how a
// rule gets satisfied.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

const tokens = JSON.parse(
  readFileSync(new URL('../src/styles/hydromart-arah-a-tokens.json', import.meta.url), 'utf8'),
);
// Every colour Arah A defines. A hex literal under src/ that is not one of these is a colour
// nobody chose.
const PALETTE = new Set(
  [...Object.values(tokens.color).map((c) => c.value), ...tokens.sequential].map((hex) =>
    hex.toLowerCase(),
  ),
);

// hydromart-digital's shared HS256 signing key and its service key, which acts as
// SUPER_ADMIN. The AI web reaches hydromart-digital only with its own asymmetric tokens
// (Plan Eksekusi section 4, decision 5), so either name appearing here means that the
// shortcut was taken.
const SECRETS = [
  ['JWT', 'ACCESS', 'SECRET'],
  ['INTERNAL', 'SERVICE', 'KEY'],
].map((parts) => parts.join('_'));

const TAILWIND_COLOURS =
  'slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|' +
  'blue|indigo|violet|purple|fuchsia|pink|rose|black|white';

/** Every tracked text file. */
const TEXT_RULES = [
  // The copyright, registered and trade mark signs are typography, not emoji.
  { id: 'emoji', re: /(?![\u00a9\u00ae\u2122])\p{Extended_Pictographic}/u, why: 'emoji' },
  {
    id: 'em-dash',
    re: /[\u2014\u2015]/,
    why: 'tanda pisah panjang; pakai koma, titik dua, atau kalimat baru',
  },
  {
    id: 'secret',
    re: new RegExp(`\\b(?:${SECRETS.join('|')})\\b`),
    why: 'nama rahasia hydromart-digital',
  },
  {
    id: 'wording',
    re: new RegExp(['\\binves', 't(?:or|asi)'].join(''), 'i'),
    why: 'Rencana Induk 4.1: tulis "calon mitra"',
  },
  { id: 'placeholder', re: /\blorem ipsum\b/i, why: 'teks isian' },
];

/** Code and styles under src/: the Arah A look has no shadow, no gradient, tokens only. */
const STYLE_RULES = [
  {
    id: 'gradient',
    re: /\bbg-(?:linear|radial|conic|gradient)-|\b(?:linear|radial|conic)-gradient\(/,
    why: 'gradien',
  },
  {
    id: 'shadow',
    re: /\b(?:shadow|drop-shadow|inset-shadow|text-shadow)-[a-z0-9[]|\b(?:box|text)-shadow\s*:(?!\s*none\b)/,
    why: 'bayangan',
  },
  {
    id: 'palette',
    re: new RegExp(
      `\\b(?:bg|text|border|ring|fill|stroke|outline|decoration|accent|caret|divide|placeholder|from|via|to)-(?:${TAILWIND_COLOURS})(?:-\\d{2,3})?\\b`,
    ),
    why: 'warna bawaan Tailwind; pakai token Arah A',
  },
];

const HEX = /#[0-9a-f]{6}(?:[0-9a-f]{2})?\b/gi;
const STYLED = /^src\/.*\.(?:tsx?|css)$/;
const BINARY = /\.(?:png|jpe?g|gif|webp|ico|woff2?|ttf|otf|pdf)$/i;

/**
 * Violations in one file's text: `{ path, line, rule, why }`. Pure, so the test feeds it
 * strings instead of files.
 */
export function scan(path, text) {
  const found = [];
  const styled = STYLED.test(path);
  text.split('\n').forEach((line, i) => {
    const at = (rule, why) => found.push({ path, line: i + 1, rule, why });
    for (const r of TEXT_RULES) if (r.re.test(line)) at(r.id, r.why);
    if (!styled) return;
    for (const r of STYLE_RULES) if (r.re.test(line)) at(r.id, r.why);
    for (const [hex] of line.matchAll(HEX)) {
      if (!PALETTE.has(hex.toLowerCase())) at('hex', `${hex} bukan warna token Arah A`);
    }
  });
  return found;
}

function trackedFiles() {
  // Tracked plus new-but-not-ignored, so a local run sees a file before it is added.
  return execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], {
    cwd: ROOT,
    encoding: 'utf8',
  })
    .split('\0')
    .filter((f) => f && !BINARY.test(f) && f !== 'package-lock.json');
}

function main() {
  const violations = [];
  let files = 0;
  for (const path of trackedFiles()) {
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
  console.log(`repo rules OK: ${files} file(s), no emoji, long dash, forbidden secret or style`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
