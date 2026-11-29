// AI-15: the one stylesheet of the public site, inlined in every page (no request, no flash). Colours come from a
// direction's tokens (src/site/themes: A "Lembar Pagi" is today's look and the default; B "Fresh Flow" is a preview,
// PR-S4). No image, no web font, no shadow, no gradient. The design pick keeps one direction and deletes the other.
import { createHash } from 'node:crypto';

import { A } from './themes/a';
import { B } from './themes/b';
import type { Theme } from './themes/types';

export type Arah = 'a' | 'b';

const build = (t: Theme): string =>
  `
*,*::before,*::after{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:${t.ground};color:${t.ink};font:1rem/1.6 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
a{color:${t.link};text-underline-offset:.2em}
a:hover{color:${t.hover}}
:focus-visible{outline:3px solid ${t.link};outline-offset:2px}
.lompat{position:absolute;left:-9999px;top:0;background:${t.surface};padding:.75rem 1rem}
.lompat:focus{left:0;z-index:1}
.kepala{background:${t.paper};border-bottom:1px solid ${t.rule}}
.kepala nav{max-width:64rem;margin:0 auto;padding:.5rem 1rem;display:flex;flex-wrap:wrap;gap:.25rem 1rem;align-items:center}
.merek{font-weight:700;color:${t.ink};text-decoration:none;min-height:44px;display:inline-flex;align-items:center;margin-right:auto}
.kepala nav a{min-height:44px;display:inline-flex;align-items:center}
.kepala nav a[aria-current="page"]{font-weight:700;color:${t.ink};text-decoration:none}
main{max-width:44rem;margin:0 auto;padding:2rem 1rem 3rem}
h1{font-size:clamp(1.75rem,5vw,2.5rem);line-height:1.2;margin:0 0 1rem}
h2{font-size:1.5rem;line-height:1.3;margin:2rem 0 .75rem}
h3{font-size:1.25rem;line-height:1.3;margin:1.5rem 0 .5rem}
p,ul,ol,dl{margin:0 0 1rem}
.angka{background:${t.info};border-left:4px solid ${t.link};padding:.75rem 1rem;margin:0 0 1rem}
.catatan{display:block;margin-top:.5rem;color:${t.warn};background:${t.warnBg};padding:.25rem .5rem;font-size:.875rem}
.sumber{color:${t.muted};font-size:.875rem}
.tombol{display:inline-flex;align-items:center;min-height:44px;padding:.5rem 1.25rem;margin:0 .75rem .75rem 0;background:${t.btn};color:${t.onBtn};font-weight:700;text-decoration:none;border:2px solid ${t.btn}}
.tombol:hover{background:${t.btnHover};border-color:${t.btnHover};color:${t.onBtn}}
.tombol.kedua{background:${t.surface};color:${t.link}}
.tombol.kedua:hover{background:${t.info};color:${t.hover}}
.isian{margin:0 0 1rem}
.isian label{display:block;font-weight:700;margin-bottom:.25rem}
.isian input:not([type=checkbox]),.isian select{width:100%;min-height:44px;padding:.5rem .75rem;font:inherit;color:${t.ink};background:${t.surface};border:2px solid ${t.muted}}
.isian [aria-invalid=true]{border-color:${t.warn}}
.isian label.cek{display:flex;gap:.75rem;font-weight:400}
.isian input[type=checkbox]{flex:none;width:24px;height:24px;margin:.25rem 0 0}
.galat{color:${t.warn};margin:.25rem 0 0;font-size:.875rem}
.sembunyi{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}
[hidden]{display:none!important}
.langkah{padding-left:1.5rem}
.langkah li{margin-bottom:.5rem}
details{border-top:1px solid ${t.rule};padding:.5rem 0}
summary{cursor:pointer;min-height:44px;display:flex;align-items:center;font-weight:700}
.kaki{background:${t.paper};border-top:1px solid ${t.rule};color:${t.muted}}
.kaki div{max-width:64rem;margin:0 auto;padding:1.5rem 1rem}
.kaki p{margin:0 0 .5rem}
@media (prefers-reduced-motion:reduce){*{scroll-behavior:auto!important;transition:none!important}}
`.replace(/\n/g, '') + t.extra;

export const THEMES: Record<Arah, Theme> = { a: A, b: B };
const SHEETS: Record<Arah, string> = { a: build(A), b: build(B) };
const HASHES: Record<Arah, string> = {
  a: `'sha256-${createHash('sha256').update(SHEETS.a).digest('base64')}'`,
  b: `'sha256-${createHash('sha256').update(SHEETS.b).digest('base64')}'`,
};

/** The stylesheet of a direction; A is the default and is byte for byte what the site shipped before the design gate. */
export const cssOf = (arah: Arah = 'a'): string => SHEETS[arah];
/** The CSP source for the inline style: a hash, so the policy needs no unsafe-inline. */
export const cssHashOf = (arah: Arah = 'a'): string => HASHES[arah];

export const CSS = SHEETS.a;
export const CSS_HASH = HASHES.a;
