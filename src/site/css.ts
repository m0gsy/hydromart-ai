// AI-15: the one stylesheet of the public site, inlined in every page (no request, no flash). Colours are the
// Arah A tokens only (scripts/repo-rules.mjs holds the palette); no image, no web font, no shadow, no gradient.
// The design directions (PR-S4) replace this file's look, not its structure.
import { createHash } from 'node:crypto';

export const CSS = `
*,*::before,*::after{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:#FFFFFF;color:#16181D;font:1rem/1.6 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
a{color:#0B4F9C;text-underline-offset:.2em}
a:hover{color:#08356A}
:focus-visible{outline:3px solid #0B4F9C;outline-offset:2px}
.lompat{position:absolute;left:-9999px;top:0;background:#FFFFFF;padding:.75rem 1rem}
.lompat:focus{left:0;z-index:1}
.kepala{background:#F4F5F7;border-bottom:1px solid #C9CDD4}
.kepala nav{max-width:64rem;margin:0 auto;padding:.5rem 1rem;display:flex;flex-wrap:wrap;gap:.25rem 1rem;align-items:center}
.merek{font-weight:700;color:#16181D;text-decoration:none;min-height:44px;display:inline-flex;align-items:center;margin-right:auto}
.kepala nav a{min-height:44px;display:inline-flex;align-items:center}
.kepala nav a[aria-current="page"]{font-weight:700;color:#16181D;text-decoration:none}
main{max-width:44rem;margin:0 auto;padding:2rem 1rem 3rem}
h1{font-size:clamp(1.75rem,5vw,2.5rem);line-height:1.2;margin:0 0 1rem}
h2{font-size:1.5rem;line-height:1.3;margin:2rem 0 .75rem}
h3{font-size:1.25rem;line-height:1.3;margin:1.5rem 0 .5rem}
p,ul,ol,dl{margin:0 0 1rem}
.angka{background:#E8F0FA;border-left:4px solid #0B4F9C;padding:.75rem 1rem;margin:0 0 1rem}
.catatan{display:block;margin-top:.5rem;color:#A94A0C;background:#FBEADF;padding:.25rem .5rem;font-size:.875rem}
.sumber{color:#4B5260;font-size:.875rem}
.tombol{display:inline-flex;align-items:center;min-height:44px;padding:.5rem 1.25rem;margin:0 .75rem .75rem 0;background:#0B4F9C;color:#FFFFFF;font-weight:700;text-decoration:none;border:2px solid #0B4F9C}
.tombol:hover{background:#08356A;border-color:#08356A;color:#FFFFFF}
.tombol.kedua{background:#FFFFFF;color:#0B4F9C}
.tombol.kedua:hover{background:#E8F0FA;color:#08356A}
.isian{margin:0 0 1rem}
.isian label{display:block;font-weight:700;margin-bottom:.25rem}
.isian input:not([type=checkbox]),.isian select{width:100%;min-height:44px;padding:.5rem .75rem;font:inherit;color:#16181D;background:#FFFFFF;border:2px solid #4B5260}
.isian [aria-invalid=true]{border-color:#A94A0C}
.isian label.cek{display:flex;gap:.75rem;font-weight:400}
.isian input[type=checkbox]{flex:none;width:24px;height:24px;margin:.25rem 0 0}
.galat{color:#A94A0C;margin:.25rem 0 0;font-size:.875rem}
.sembunyi{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}
[hidden]{display:none!important}
.langkah{padding-left:1.5rem}
.langkah li{margin-bottom:.5rem}
details{border-top:1px solid #C9CDD4;padding:.5rem 0}
summary{cursor:pointer;min-height:44px;display:flex;align-items:center;font-weight:700}
.kaki{background:#F4F5F7;border-top:1px solid #C9CDD4;color:#4B5260}
.kaki div{max-width:64rem;margin:0 auto;padding:1.5rem 1rem}
.kaki p{margin:0 0 .5rem}
@media (prefers-reduced-motion:reduce){*{scroll-behavior:auto!important;transition:none!important}}
`.replace(/\n/g, '');

/** The CSP source for the inline style: a hash, so the policy needs no unsafe-inline. */
export const CSS_HASH = `'sha256-${createHash('sha256').update(CSS).digest('base64')}'`;
