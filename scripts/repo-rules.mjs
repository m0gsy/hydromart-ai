#!/usr/bin/env node
// The repository's text rules (Plan Eksekusi, "Aturan anti AI-slop"; PR AI-1). The CLI that
// CI runs is scripts/check-repo-rules.mjs; this module only defines what a line may not hold.
//
// Nothing in the repository may contain what this forbids, this file and its test included,
// so every pattern below is spelled with escapes or assembled from parts. A rule that needed
// an exception for its own definition would teach the codebase that exceptions are how a
// rule gets satisfied.
import { readFileSync } from 'node:fs';

const tokens = JSON.parse(
  readFileSync(new URL('../src/styles/hydromart-tokens.json', import.meta.url), 'utf8'),
);
// Every colour token Hydromart defines. A hex literal under src/ that is not one of these is a colour nobody chose.
const PALETTE = new Set(
  Object.values(tokens.color).map((c) => c.value).concat(tokens.sequential).map((hex) => hex.toLowerCase()),
);

// depothydromart.id has its own palette (tokens.site, the redesign the owner approved in Dec 2026), legal only in the site's code.
const SITE_PALETTE = new Set(Object.values(tokens.site));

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
  'blue|indigo|violet|purple|fuchsia|pink|rose|mauve|olive|mist|taupe|black|white';

/** Every tracked text file. */
const TEXT_RULES = [
  // The copyright, registered and trade mark signs are typography, not emoji.
  { id: 'emoji', re: /(?![\u00a9\u00ae\u2122])\p{Extended_Pictographic}|\p{Regional_Indicator}|\u{20E3}/u, why: 'emoji' },
  {
    id: 'em-dash',
    re: /[\u2014\u2015]/,
    why: 'tanda pisah panjang; pakai koma, titik dua, atau kalimat baru',
  },
  {
    id: 'secret',
    re: new RegExp(SECRETS.join('|')),
    why: 'nama rahasia hydromart-digital',
  },
  {
    id: 'wording',
    re: new RegExp(['\\binves', 't(?:or|asi)'].join(''), 'i'),
    why: 'Rencana Induk 4.1: tulis "calon mitra"',
  },
  { id: 'placeholder', re: /\blorem ipsum\b/i, why: 'teks isian' },
];

/** Code and styles under src/: the Hydromart look has no shadow, no gradient, tokens only. */
const STYLE_RULES = [
  {
    id: 'gradient',
    re: /\bbg-(?:linear|radial|conic|gradient)-|\b(?:linear|radial|conic)-gradient\(/,
    why: 'gradien',
  },
  {
    id: 'shadow',
    re: /\b(?:shadow|drop-shadow|inset-shadow|text-shadow)-(?!none\b)[a-z0-9[]|\b(?:box|text)-shadow\s*:(?!\s*none\b)/,
    why: 'bayangan',
  },
  {
    id: 'palette',
    re: new RegExp(
      `\\b(?:bg|text|border|ring|fill|stroke|outline|decoration|accent|caret|divide|placeholder|from|via|to)(?:-[a-z]+)?-(?:${TAILWIND_COLOURS})(?:-\\d{2,3})?\\b`,
    ),
    why: 'warna bawaan Tailwind; pakai token Hydromart',
  },
  {
    id: 'colour-fn',
    re: /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color-mix)\(/,
    why: 'warna di luar token Hydromart',
  },
];

/**
 * The public site (AI-15: src/site and src/app/situs, tests excluded): plain HTML with no script file, no
 * outside address in src or href, no cookie or storage, no tracker, no markup injection, no inline style
 * attribute (the CSP allows one hashed stylesheet), and none of the promises the claims registry bans.
 * The phrases are assembled, as this file may not hold what it forbids.
 */
const IN_SITE = /^src\/site\//;
const SITE_PATH = /^src\/(?:site|app\/situs)\/(?!.*\.test\.)/;
const SITE_PHRASES = ['pasti untung', 'untung pasti', 'dijamin', 'bebas risiko', 'tanpa risiko', 'penghasilan pasti', 'testimoni', 'kesaksian', 'kata pelanggan', 'kata mitra'];
const SITE_RULES = [
  // A script file only from this origin: a path ("/skrip/x.js") or a template that builds one, never an address.
  { id: 'site-script', re: /<script\b[^>]*\bsrc\s*=\s*(?!["']?(?:\/[^/\\]|\$\{))/i, why: 'situs: skrip hanya dari berkas situs sendiri' },
  { id: 'site-origin', re: /\b(?:src|href)\s*=\s*["']?https?:/i, why: 'situs: tanpa alamat luar di src atau href' },
  { id: 'site-storage', re: /document\.cookie|localStorage|sessionStorage|set-cookie/i, why: 'situs: tanpa cookie atau penyimpanan' },
  { id: 'site-tracker', re: /gtag|fbq\(|googletagmanager|google-analytics|fonts\.googleapis/i, why: 'situs: tanpa pelacak atau font luar' },
  { id: 'site-markup', re: /innerHTML|outerHTML|insertAdjacentHTML|document\.write/, why: 'situs: tanpa penyisipan markup' },
  { id: 'site-style-attr', re: /\bstyle\s*=\s*["'{]/, why: 'situs: tanpa atribut style (CSP hanya mengizinkan satu stylesheet)' },
  {
    id: 'site-promise',
    re: new RegExp(`\\b(?:${SITE_PHRASES.map((p) => p.replace(' ', '\\s+')).join('|')})`, 'i'),
    why: 'situs: janji dan testimoni dilarang',
  },
];

// Two openings the owner made for the redesign (24 Dec 2026), one file each: Paket Group is written for the people its
// approved copy names, and the design draws three soft shadows. Everywhere else both rules hold.
const OPEN = { 'src/site/content.ts': 'wording', 'src/site/css.ts': 'shadow' };

const HEX = /#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})\b/gi;
const STYLED = /^src\/.*\.(?:[cm]?[jt]sx?|css|svg|html|mdx?)$/;
export const BINARY = /\.(?:png|jpe?g|gif|webp|ico|woff2?|ttf|otf|pdf)$/i;

/**
 * Violations in one file's text: `{ path, line, rule, why }`. Pure, so the test feeds it
 * strings instead of files.
 */
export function scan(path, text) {
  const found = [];
  const styled = STYLED.test(path);
  text.split('\n').forEach((line, i) => {
    const at = (rule, why) => found.push({ path, line: i + 1, rule, why });
    for (const r of TEXT_RULES) if (r.id !== OPEN[path] && r.re.test(line)) at(r.id, r.why);
    if (SITE_PATH.test(path)) for (const r of SITE_RULES) if (r.re.test(line)) at(r.id, r.why);
    if (!styled) return;
    for (const r of STYLE_RULES) if (r.id !== OPEN[path] && r.re.test(line)) at(r.id, r.why);
    for (const [hex] of line.matchAll(HEX)) {
      if (!(IN_SITE.test(path) ? SITE_PALETTE : PALETTE).has(hex.toLowerCase())) at('hex', `${hex} bukan warna token Hydromart`);
    }
  });
  return found;
}
