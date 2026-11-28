// AI-15: the public pages as strings. Pure functions, no React and no client runtime: the page is HTML plus one
// inlined stylesheet, so the first-page JavaScript is zero (PR-S1; the Konsultasi script comes with PR-S3).
// Everything a person typed is escaped; a number reaches the page only through a registry claim (CLAIM, FIGURE).
import { LEGAL_REQUIRED } from '@/lib/claims/rules';
import { longDate } from '@/lib/read/format';

import type { Block } from './blocks';
import { CSS } from './css';
import { basePath, type SiteMode } from './mode';
import { PAGES } from './pages';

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

function cta(kind: string, ctx: RenderCtx): string {
  if (kind === 'WA') {
    return ctx.waNumber ? `<a class="tombol kedua" href="${esc(WA_ORIGIN + ctx.waNumber)}" rel="noopener noreferrer">Chat WhatsApp</a>` : '';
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

type Shell = { mode: SiteMode; slug: string; path: string; title: string; description: string; indexable: boolean; origin: string | null; body: string; footerCtx: Pick<RenderCtx, 'privacyUrl' | 'contactEmail'> };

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
    `<meta property="og:title" content="${esc(o.title)}"><meta property="og:description" content="${esc(o.description)}">${ld}<style>${CSS}</style></head>` +
    `<body><a class="lompat" href="#isi">Lewati ke isi</a>${header(o.mode, o.slug)}<main id="isi">${o.body}</main>${footer(o.footerCtx)}</body></html>`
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
    body: `${preview}<h1>${esc(ctx.page.title)}</h1>${blocksHtml(ctx)}`,
    footerCtx: ctx,
  });
}

/** The 404 and 503 pages: the same shell, no script, never indexed. */
export const messagePage = (mode: Exclude<SiteMode, 'off'>, title: string, text: string, ctx: Pick<RenderCtx, 'privacyUrl' | 'contactEmail'>): string =>
  shell({ mode, slug: '', path: '/', title: `${title} | ${BRAND}`, description: text, indexable: false, origin: null, body: `<h1>${esc(title)}</h1><p>${esc(text)}</p>`, footerCtx: ctx });
