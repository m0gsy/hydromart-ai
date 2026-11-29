// AI-15: the public pages as strings. Pure functions, no React and no client runtime: the page is HTML plus one
// inlined stylesheet plus one small script file (script.ts: hit counts and the Konsultasi form), no framework.
// Everything a person typed is escaped; a number reaches the page only through a registry claim (CLAIM, FIGURE).
import { LEGAL_REQUIRED } from '@/lib/claims/rules';
import { CAPITAL, OWNERSHIP, START_PLAN } from '@/lib/crm/labels';
import { FORM_CONSENT_TEXT, FORM_CONSENT_VERSION } from '@/lib/leads/consent-text';
import { longDate } from '@/lib/read/format';

import type { Block } from './blocks';
import { cssOf, type Arah } from './css';
import { basePath, type SiteMode } from './mode';
import { PAGES } from './pages';
import { SCRIPT_FILE } from './script';

export type SiteClaim = {
  id: string;
  text: string;
  category: string;
  figureKey: string | null;
  validFrom: string;
  validTo: string | null;
  /** claim_legal_state on the day: NONE, CLEARED, CHANGES, NOT_CLEARED, EXPIRED. */
  legalState: string;
  prospectusLabel: string | null;
  prospectusIssuedOn: string | null;
};
export type PageData = { slug: string; title: string; metaTitle: string; metaDescription: string; blocks: Block[] };
export type RenderCtx = {
  mode: Exclude<SiteMode, 'off'>;
  page: PageData;
  claims: readonly SiteClaim[];
  /** WIB day. */
  today: string;
  /** Public origin from SITE_URL, or null (then there is no canonical link). */
  origin: string | null;
  indexable: boolean;
  /** Digits only, country code first (LEAD_FORM_WA_NUMBER), or null. */
  waNumber: string | null;
  privacyUrl: string | null;
  contactEmail: string | null;
  /** Load the site script (view count, WhatsApp clicks, the Konsultasi form). False in the staff preview, which must not count. */
  script?: boolean;
  /** Origin of the AI web the script talks to (SITE_AI_ORIGIN); blank is the page's own origin (staging preview). */
  aiOrigin?: string;
  /** Design direction (PR-S4); A when absent. Only the preview mode ever sets B. */
  arah?: Arah;
};

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ESC[c] ?? c);
const lines = (s: string): string => esc(s).replace(/\n/g, '<br>');

const WA_ORIGIN = 'https://wa.me/';
const BRAND = 'Hydromart';

/** Where a page is reached from this mode: "/situs/peluang" in preview, "/peluang" on the site host. */
export const hrefTo = (mode: SiteMode, path: string): string => (path === '/' ? basePath(mode) || '/' : `${basePath(mode)}${path}`);

/** The claim a CLAIM or FIGURE block shows, or null when it must be left out: not valid today, or (live) a legal-required claim without a clearance. */
export function resolveClaim(b: Block, ctx: Pick<RenderCtx, 'claims' | 'today' | 'mode'>): { claim: SiteClaim; note: boolean } | null {
  if (b.type !== 'CLAIM' && b.type !== 'FIGURE') return null;
  const claim = ctx.claims.find((c) => (b.type === 'CLAIM' ? c.id === b.claimId : c.figureKey === b.figureKey));
  if (!claim || claim.validFrom > ctx.today || (claim.validTo !== null && claim.validTo < ctx.today)) return null;
  const uncleared = LEGAL_REQUIRED({ category: claim.category, figureKey: claim.figureKey }) && claim.legalState !== 'CLEARED';
  // A missing number is safer than a wrong one: the live site omits it; the preview shows it with a note.
  return uncleared && ctx.mode === 'live' ? null : { claim, note: uncleared };
}

export const claimBlock = (c: SiteClaim, note: boolean): string =>
  `<p class="angka">${esc(c.text)}${note ? '<span class="catatan">Belum ditinjau hukum (hanya terlihat di pratinjau).</span>' : ''}</p>`;
export const faq = (items: { q: string; a: string }[]): string =>
  items.map((x) => `<details><summary>${esc(x.q)}</summary><p>${lines(x.a)}</p></details>`).join('');
export const steps = (items: string[]): string => `<ol class="langkah">${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ol>`;

const waLink = (number: string): string => `<a class="tombol kedua" data-wa href="${esc(WA_ORIGIN + number)}" rel="noopener noreferrer">Chat WhatsApp</a>`;

/** The Konsultasi form: hidden until the script has a token; closed copy and no-JavaScript copy beside it. The WhatsApp button never depends on the form. */
export function konsultasi(ctx: Pick<RenderCtx, 'waNumber' | 'privacyUrl'>): string {
  const input = (name: string, label: string, extra = ''): string =>
    `<div class="isian"><label for="f-${name}">${label}</label><input id="f-${name}" name="${name}" aria-describedby="e-${name}" ${extra}><p class="galat" id="e-${name}" hidden></p></div>`;
  const select = (name: string, label: string, options: Record<string, string>, chosen: string): string =>
    `<div class="isian"><label for="f-${name}">${label}</label><select id="f-${name}" name="${name}" aria-describedby="e-${name}">${Object.entries(options)
      .map(([v, t]) => `<option value="${esc(v)}"${v === chosen ? ' selected' : ''}>${esc(t)}</option>`)
      .join('')}</select><p class="galat" id="e-${name}" hidden></p></div>`;
  return (
    `<section id="konsul" aria-labelledby="konsul-judul"><h2 id="konsul-judul">Isi formulir konsultasi</h2>` +
    `<noscript><p class="catatan">Formulir ini memerlukan JavaScript. Aktifkan JavaScript, atau hubungi kami lewat WhatsApp.</p></noscript>` +
    `<div id="konsul-tutup" hidden><h3>Formulir belum dibuka.</h3><p>Pendaftaran calon mitra Hydromart belum dibuka. Silakan kembali lagi nanti.</p></div>` +
    `<p id="konsul-status" class="catatan" role="alert" tabindex="-1" hidden></p>` +
    `<form id="konsul-form" data-v="${esc(FORM_CONSENT_VERSION)}" novalidate hidden>` +
    input('fullName', 'Nama lengkap', 'autocomplete="name" maxlength="120"') +
    input('phone', 'Nomor HP', 'type="tel" inputmode="tel" autocomplete="tel" maxlength="20"') +
    input('city', 'Kota', 'autocomplete="address-level2" maxlength="80"') +
    input('province', 'Provinsi', 'autocomplete="address-level1" maxlength="80"') +
    select('capitalRange', 'Perkiraan dana', CAPITAL, 'UNKNOWN') +
    select('locationOwnership', 'Status lokasi', OWNERSHIP, 'UNKNOWN') +
    select('startPlan', 'Rencana mulai', START_PLAN, 'UNDECIDED') +
    `<div class="sembunyi" aria-hidden="true"><label for="f-kantor_url">Kantor</label><input id="f-kantor_url" name="kantor_url" tabindex="-1" autocomplete="off"></div>` +
    `<div class="isian"><label class="cek" for="f-consent"><input type="checkbox" id="f-consent" name="consent" aria-describedby="e-consent"><span>${esc(FORM_CONSENT_TEXT)}</span></label>` +
    (ctx.privacyUrl ? `<p><a href="${esc(ctx.privacyUrl)}">Kebijakan privasi</a></p>` : '') +
    `<p class="galat" id="e-consent" hidden></p></div>` +
    `<button class="tombol" type="submit" name="kirim">Kirim</button></form>` +
    (ctx.waNumber ? `<p>${waLink(ctx.waNumber)}</p>` : '') +
    `</section>`
  );
}

function cta(kind: string, ctx: RenderCtx): string {
  if (kind === 'WA') {
    return ctx.waNumber ? waLink(ctx.waNumber) : '';
  }
  return kind === 'PELUANG'
    ? `<a class="tombol kedua" href="${esc(hrefTo(ctx.mode, '/peluang'))}">Lihat peluang dan paket</a>`
    : `<a class="tombol" href="${esc(hrefTo(ctx.mode, '/konsultasi'))}">Konsultasi gratis</a>`;
}

/** The blocks as HTML, plus the prospectus line when a figure from a registered version was shown. */
export function blocksHtml(ctx: RenderCtx): string {
  const labels: { label: string; issued: string | null }[] = [];
  const html = ctx.page.blocks
    .map((b) => {
      switch (b.type) {
        case 'HEADING':
          return `<h${b.level}>${esc(b.text)}</h${b.level}>`;
        case 'PARAGRAPH':
          return `<p>${lines(b.text)}</p>`;
        case 'LIST':
          return `<ul>${b.items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`;
        case 'STEPS':
          return steps(b.items);
        case 'FAQ':
          return faq(b.items);
        case 'CTA':
          return cta(b.kind, ctx);
        default: {
          const r = resolveClaim(b, ctx);
          if (!r) return '';
          if (b.type === 'FIGURE' && r.claim.prospectusLabel && !labels.some((l) => l.label === r.claim.prospectusLabel)) {
            labels.push({ label: r.claim.prospectusLabel, issued: r.claim.prospectusIssuedOn });
          }
          return claimBlock(r.claim, r.note);
        }
      }
    })
    .join('');
  const first = labels[0];
  const source = first
    ? `<p class="sumber">Angka mengikuti prospektus versi ${esc(labels.map((l) => l.label).join(' dan '))}${first.issued ? `, berlaku sejak ${esc(longDate(first.issued))}` : ''}. Bukan jaminan hasil; hasil tiap depot berbeda.</p>`
    : '';
  return html + source;
}

export const header = (mode: SiteMode, slug: string): string =>
  `<header class="kepala"><nav aria-label="Utama"><a class="merek" href="${esc(hrefTo(mode, '/'))}">${BRAND}</a>${PAGES.filter((p) => p.slug !== 'beranda')
    .map((p) => `<a href="${esc(hrefTo(mode, p.path))}"${p.slug === slug ? ' aria-current="page"' : ''}>${esc(p.nav)}</a>`)
    .join('')}</nav></header>`;

// A plain address: no space, query, fragment or percent escape that could change what mailto: opens.
const EMAIL = /^[A-Za-z0-9._+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/;
export const footer = (ctx: Pick<RenderCtx, 'privacyUrl' | 'contactEmail'>): string =>
  `<footer class="kaki"><div><p>${BRAND} adalah merek Indowater.</p>${ctx.privacyUrl ? `<p><a href="${esc(ctx.privacyUrl)}">Kebijakan privasi</a></p>` : ''}${
    ctx.contactEmail && EMAIL.test(ctx.contactEmail) ? `<p>Kontak: <a href="mailto:${esc(ctx.contactEmail)}">${esc(ctx.contactEmail)}</a></p>` : ''
  }</div></footer>`;

type Shell = { arah?: Arah; script?: { aiOrigin: string }; mode: SiteMode; slug: string; path: string; title: string; description: string; indexable: boolean; origin: string | null; body: string; footerCtx: Pick<RenderCtx, 'privacyUrl' | 'contactEmail'> };

const script = (o: Shell): string => {
  const base = basePath(o.mode);
  return o.script ? `<script src="${base}/skrip/${SCRIPT_FILE}" defer data-hit="${base}/_hit" data-slug="${esc(o.slug)}" data-ai="${esc(o.script.aiOrigin)}"></script>` : '';
};

/** The whole document around a page body: head (title, description, robots, canonical, Open Graph, Organization), the shell, one inline style. */
function shell(o: Shell): string {
  const url = o.origin ? `${o.origin}${o.path}` : null;
  const ld = o.origin ? `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@type': 'Organization', name: BRAND, url: o.origin })}</script>` : '';
  return (
    `<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    // ponytail: an empty data: icon, so the browser never asks for /favicon.ico (a 404 there is a console
    // error that costs the Lighthouse best-practices score); a real icon arrives with the design pick (S4).
    `<link rel="icon" href="data:,">` +
    `<title>${esc(o.title)}</title><meta name="description" content="${esc(o.description)}">` +
    `<meta name="robots" content="${o.indexable ? 'index,follow' : 'noindex,nofollow'}">` +
    (url ? `<link rel="canonical" href="${esc(url)}"><meta property="og:url" content="${esc(url)}">` : '') +
    `<meta property="og:type" content="website"><meta property="og:locale" content="id_ID"><meta property="og:site_name" content="${BRAND}">` +
    `<meta property="og:title" content="${esc(o.title)}"><meta property="og:description" content="${esc(o.description)}">${ld}<style>${cssOf(o.arah)}</style></head>` +
    `<body><a class="lompat" href="#isi">Lewati ke isi</a>${header(o.mode, o.slug)}<main id="isi">${o.body}</main>${footer(o.footerCtx)}${script(o)}</body></html>`
  );
}

/** One page. The path is the public path of the page ("/" or "/peluang"), for the canonical link. */
export function renderPage(ctx: RenderCtx, path: string): string {
  const preview = ctx.mode === 'preview' ? '<p class="catatan">Pratinjau: halaman ini belum tayang dan tidak diindeks.</p>' : '';
  return shell({
    mode: ctx.mode,
    slug: ctx.page.slug,
    path,
    title: ctx.page.metaTitle,
    description: ctx.page.metaDescription,
    indexable: ctx.indexable,
    origin: ctx.origin,
    body: `${preview}<h1>${esc(ctx.page.title)}</h1>${blocksHtml(ctx)}${ctx.page.slug === 'konsultasi' ? konsultasi(ctx) : ''}`,
    footerCtx: ctx,
    arah: ctx.arah,
    script: ctx.script ? { aiOrigin: ctx.aiOrigin ?? '' } : undefined,
  });
}

/** The 404 and 503 pages: the same shell, no script, never indexed. */
export const messagePage = (mode: Exclude<SiteMode, 'off'>, title: string, text: string, ctx: Pick<RenderCtx, 'privacyUrl' | 'contactEmail'>): string =>
  shell({ mode, slug: '', path: '/', title: `${title} | ${BRAND}`, description: text, indexable: false, origin: null, body: `<h1>${esc(title)}</h1><p>${esc(text)}</p>`, footerCtx: ctx });
