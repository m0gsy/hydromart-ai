// AI-15 / AK-5a: the one stylesheet of the public site, inlined in every page (no request, no flash), in the Desain Akrab
// look (src/site/theme.ts). No image, no shadow, no gradient, no text under 14 px. The only file it loads is the site font
// (@font-face, font-src 'self'). The font URL depends on where the site is mounted (/font on the site host, /situs/font in
// the preview), so there are two sheets, each with its own hash in the CSP.
import { createHash } from 'node:crypto';

import { FONT_FILE } from './assets';
import { basePath, type SiteMode } from './mode';
import { THEME as t } from './theme';

const sheet = (base: string): string =>
  `
@font-face{font-family:"Plus Jakarta Sans";src:url(${base}/font/${FONT_FILE}) format("woff2");font-weight:400 800;font-style:normal;font-display:swap}
*,*::before,*::after{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;scroll-behavior:smooth;scroll-padding-top:5rem}
body{margin:0;background:${t.surface};color:${t.ink};font:500 1.0625rem/1.5 "Plus Jakarta Sans","Segoe UI",system-ui,sans-serif}
@media (min-width:64rem){body{font-size:1rem}}
a{color:${t.link};text-underline-offset:.2em}
a:hover{color:${t.hover}}
:focus-visible{outline:3px solid ${t.btn};outline-offset:2px}
.lompat{position:absolute;left:-9999px;top:0;background:${t.surface};padding:.75rem 1rem}
.lompat:focus{left:0;z-index:2}
.kepala{background:${t.paper};border-bottom:1px solid ${t.rule}}
.kepala nav{max-width:64rem;margin:0 auto;padding:.5rem 1rem;display:flex;gap:.25rem 1rem;align-items:center;position:relative}
.merek{display:inline-flex;align-items:center;min-height:48px;margin-right:auto}
.merek img{display:block;height:28px;width:auto}
.nav-d{display:none;gap:.25rem 1.25rem;margin-right:auto}
.kepala a:not(.tombol,.merek){color:${t.ink};text-decoration:none;font-weight:600;min-height:48px;display:inline-flex;align-items:center}
.kepala a:not(.tombol,.merek):hover{text-decoration:underline}
.kepala a[aria-current="page"]{text-decoration:underline}
.kepala .tombol{margin:0;padding:.5rem 1rem;font-size:.875rem}
.menu{border:0;padding:0;margin:0;background:none}
.menu summary{min-height:48px;min-width:48px;padding:0 .75rem;border:1px solid ${t.muted};border-radius:10px;font-weight:600;justify-content:center}
.menu summary::after{display:none}
.menu div{position:absolute;right:1rem;left:1rem;top:100%;z-index:1;background:${t.paper};border:1px solid ${t.rule};border-radius:12px;padding:.5rem 1rem;display:flex;flex-direction:column}
@media (min-width:48rem){.nav-d{display:flex}.menu{display:none}.kepala .tombol{font-size:1rem;padding:.5rem 1.25rem}}
main>section{padding:3rem max(1rem,calc((100% - 64rem)/2))}
main>section:nth-child(even){background:${t.ground}}
h1,h2,h3{font-weight:800;margin:0}
h1{font-size:clamp(2rem,6vw,2.75rem);line-height:1.1;letter-spacing:-.02em;margin-bottom:1rem;max-width:20ch}
h2{font-size:1.5rem;line-height:1.25;margin-bottom:1.5rem}
h3{font-size:1rem;line-height:1.35;font-weight:700;margin-bottom:.25rem}
@media (min-width:64rem){h2{font-size:1.875rem;line-height:1.2}}
p,ul,ol,dl{margin:0 0 1rem}
section>*:last-child{margin-bottom:0}
.hero{max-width:40rem}
.lead{font-size:1.125rem;color:${t.muted}}
.aksi{display:flex;flex-wrap:wrap;gap:.75rem;margin-bottom:1rem}
.angka{background:${t.info};border-radius:12px;padding:.75rem 1rem;margin:0 0 1rem}
.catatan{display:block;margin-top:.5rem;color:${t.warn};background:${t.warnBg};padding:.25rem .5rem;font-size:.875rem;border:1px solid #d2671a;border-radius:8px}
.sumber{color:${t.muted};font-size:.875rem;margin-top:1rem}
.tombol{font:inherit;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:.5rem 1.25rem;margin:0;background:${t.btn};color:${t.onBtn};font-weight:700;text-decoration:none;border:2px solid ${t.btn};border-radius:10px}
.tombol:hover{background:${t.btnHover};border-color:${t.btnHover};color:${t.onBtn}}
.tombol svg{width:20px;height:20px;margin-right:.5rem;fill:currentColor}
.aksi-form{display:flex;flex-direction:column;gap:.75rem}.aksi-form .tombol{width:100%}
.nota{margin:.75rem 0 0;color:${t.muted};font-size:.875rem}
@media (min-width:48rem){.aksi-form{flex-direction:row}.aksi-form .tombol{width:auto}}
.tombol.kedua{background:${t.surface};color:${t.ink};border-color:${t.muted}}
.tombol.kedua:hover{background:${t.info};color:${t.ink}}
.kartu,.tabel,details{background:${t.surface};border:1px solid ${t.rule};border-radius:12px}
.kartu-langkah{list-style:none;padding:0;display:grid;gap:1rem;counter-reset:n}
.kartu-langkah li{display:flex;gap:.75rem;padding:1rem;margin:0;counter-increment:n}
.kartu-langkah li::before{content:counter(n);flex:none;width:2rem;height:2rem;border-radius:50%;background:${t.btn};color:${t.onBtn};font-weight:700;display:flex;align-items:center;justify-content:center}
.kartu-langkah p,.kartu p{margin:0;color:${t.muted}}
.kartu-grid{display:grid;gap:1rem}
.kartu-grid .kartu{padding:0;background:none;border:0;border-radius:0}
.kartu-grid .angka{margin:.75rem 0 0;color:${t.ink}}
@media (min-width:48rem){.kartu-langkah,.kartu-grid{grid-template-columns:repeat(3,1fr)}}
.tabel{overflow:hidden}
table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
caption{text-align:left;padding:.75rem 1rem;font-weight:700}
th,td{text-align:left;padding:.75rem 1rem;vertical-align:top;border-top:1px solid ${t.rule}}
thead th{background:${t.ground};border-top:0;font-size:.875rem;color:${t.muted}}
@media (max-width:39.99rem){
.tabel{border:0;background:none}
thead{position:absolute;left:-9999px}
table,tbody,tr,th,td{display:block}
tr{background:${t.surface};border:1px solid ${t.rule};border-radius:12px;margin-bottom:.75rem;padding:.5rem 0}
th,td{border:0;padding:.25rem 1rem}
tbody th{font-size:1rem}
td::before{content:attr(data-k);display:block;font-size:.875rem;color:${t.muted}}}
.isian{margin:0 0 1rem}
.isian label{display:block;font-weight:700;margin-bottom:.25rem}
.isian input:not([type=checkbox]):not([type=radio]),.isian select{width:100%;min-height:48px;padding:.5rem .75rem;font:inherit;color:${t.ink};background:${t.surface};border:1px solid ${t.muted};border-radius:10px}
.isian [aria-invalid=true]{border-color:${t.warn}}
.isian label.cek{display:flex;align-items:center;gap:.75rem;min-height:48px;font-weight:500}
.isian input[type=checkbox],.isian input[type=radio]{flex:none;width:24px;height:24px;margin:0}
.isian label.cek.ats{align-items:flex-start}.isian label.cek.ats input{margin-top:.25rem}
.isian fieldset{border:0;margin:0;padding:0}.isian legend{font-weight:700;margin-bottom:.25rem;padding:0}
#konsul-form,#konsul-status,#konsul-tutup{max-width:36rem}
#konsul-form{background:${t.surface};border:1px solid ${t.rule};border-radius:12px;padding:1.25rem}
.galat{color:${t.warn};margin:.25rem 0 0;font-size:.875rem}
.sembunyi{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}
[hidden]{display:none!important}
.langkah{padding-left:1.5rem}
.langkah li{margin-bottom:.5rem}
details{padding:0 1rem;margin-bottom:.5rem}
summary{cursor:pointer;min-height:48px;display:flex;align-items:center;justify-content:space-between;gap:1rem;font-weight:700;list-style:none}
summary::-webkit-details-marker{display:none}
summary::after{content:"";flex:none;width:.5rem;height:.5rem;border-right:2px solid ${t.ink};border-bottom:2px solid ${t.ink};transform:rotate(-45deg)}
details[open]>summary::after{transform:rotate(45deg)}
details p{color:${t.muted}}
.kaki{background:${t.ink};color:${t.rule}}
.kaki div{max-width:64rem;margin:0 auto;padding:2rem 1rem}
.kaki p{margin:0 0 .5rem}
.kaki a{color:${t.paper}}
.kaki strong{color:${t.paper}}
.tautan{display:flex;flex-wrap:wrap;gap:0 1.5rem;margin-top:1rem!important}
.tautan a{min-height:48px;display:inline-flex;align-items:center}
@media (prefers-reduced-motion:reduce){*{scroll-behavior:auto!important;transition:none!important}html{scroll-behavior:auto}}
`.replace(/\n/g, '');

const sheets = { live: sheet(basePath('live')), preview: sheet(basePath('preview')) };
const hash = (css: string): string => `'sha256-${createHash('sha256').update(css).digest('base64')}'`;

/** The sheet for a mode, and its CSP source: a hash, so the policy needs no unsafe-inline. */
export const cssFor = (mode: SiteMode): string => (mode === 'live' ? sheets.live : sheets.preview);
export const cssHashFor = (mode: SiteMode): string => hash(cssFor(mode));

/** The live (site host) sheet. */
export const CSS: string = sheets.live;
export const CSS_HASH = hash(CSS);
