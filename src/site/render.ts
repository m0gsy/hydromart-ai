// AI-15: the public pages as strings. Pure functions, no React and no client runtime: a page is HTML plus one inlined
// stylesheet plus one small script file (script.ts). The words and numbers are code: one file per page in body/, every
// number and price in content.ts. The database gives a page its title and description for search engines, nothing else.
// What a person typed (the meta) and every setting is escaped.
import { DISPLAY_FONT, ICON_FILE, LOGO_FILES, TEXT_FONT } from './assets';
import { beranda } from './body/beranda';
import { depot } from './body/depot';
import { depotDetail } from './body/depot-detail';
import { faq } from './body/faq';
import { galeri } from './body/galeri';
import { konsultasi } from './body/konsultasi';
import { peluang } from './body/peluang';
import { kelola, tentang } from './body/tentang';
import { instagram, perusahaan, toko } from './content';
import { cssFor } from './css';
import { depotPath, jam, type Depot } from './depots';
import { basePath, type SiteMode } from './mode';
import type { PageSlug } from './pages';
import { consult, emailOk, esc, hero, hrefTo, waHref, waText, type BodyCtx, type RenderCtx } from './parts';
import { photoAt } from './photos';
import { SCRIPT_FILE } from './script';

export { esc, hrefTo, type PageData, type RenderCtx } from './parts';

const BRAND = 'Hydromart';
const BODY: Record<PageSlug, (ctx: BodyCtx) => string> = { beranda, tentang, peluang, faq, konsultasi, kelola, depot, galeri };

/** Label, where it goes, and the page it belongs to. */
const NAV = [
  ['Cara kerja', '/#cara-kerja', ''],
  ['Paket', '/peluang', 'peluang'],
  ['Depot kami', '/depot', 'depot'],
  ['Galeri', '/galeri', 'galeri'],
  ['Tentang', '/tentang', 'tentang'],
  ['FAQ', '/faq', 'faq'],
] as const;

export const header = (mode: SiteMode, slug: string, below = false): string => {
  // /kelola sits under Tentang, the page of one depot under Depot kami: marked as the current part of the site, not as the page itself.
  const current = (of: string): string =>
    of !== '' && of === slug ? ` aria-current="${below ? 'true' : 'page'}"` : of === 'tentang' && slug === 'kelola' ? ' aria-current="true"' : '';
  const links = NAV.map(([label, to, of]) => `<a href="${esc(hrefTo(mode, to))}"${current(of)}>${label}</a>`).join('');
  const png = (f: string): string => `${basePath(mode)}/brand/${f}`;
  return (
    `<header class="kepala"><div class="w"><a class="merek" href="${esc(hrefTo(mode, '/'))}"><img src="${png(LOGO_FILES[0])}" srcset="${png(LOGO_FILES[0])} 234w, ${png(LOGO_FILES[1])} 466w" sizes="222px" width="222" height="38" alt="HYDROMART, ke beranda"></a>` +
    `<nav class="nav" aria-label="Menu utama">${links}</nav>${consult({ mode }, 'biru')}` +
    `<details class="menu"><summary>Menu</summary><nav aria-label="Menu ponsel">${links}${consult({ mode }, 'biru')}</nav></details></div></header>`
  );
};

export type FooterCtx = Pick<RenderCtx, 'privacyUrl' | 'contactEmail'> & Partial<Pick<RenderCtx, 'termsUrl' | 'waNumber'>> & { mode?: SiteMode };
export const footer = (ctx: FooterCtx): string => {
  const mode: SiteMode = ctx.mode ?? 'live';
  const link = (path: string, label: string): string => `<a href="${esc(hrefTo(mode, path))}">${label}</a>`;
  return (
    `<footer class="kaki"><div class="w"><div class="atas"><div class="siapa-kami"><p>${perusahaan.nama}</p><p>Pemberi waralaba HYDROMART. STPW ${perusahaan.stpw} (OSS, ${perusahaan.stpwTanggal}). Logo Waralaba Indonesia terdaftar ${perusahaan.logoWaralaba}.</p>` +
    `<p>${perusahaan.alamat}.</p><p>Depot dikelola PT Hydromart Kelola Profesional dan mitra waralaba.</p></div>` +
    `<nav aria-label="Tautan kaki halaman">${link('/peluang', 'Peluang dan paket')}${link('/depot', 'Depot kami')}${link('/galeri', 'Galeri')}${link('/tentang', 'Tentang Indowater')}${link('/kelola', 'Tentang Kelola')}${link('/faq', 'FAQ')}<a href="${toko}">Pesan air minum</a></nav>` +
    `<div class="hubungi"><p>Hubungi tim kemitraan</p>${ctx.waNumber ? `<a data-wa href="${waHref(ctx.waNumber)}" rel="noopener noreferrer">WhatsApp ${waText(ctx.waNumber)}</a>` : ''}${
      emailOk(ctx.contactEmail) ? `<a href="mailto:${esc(ctx.contactEmail)}">${esc(ctx.contactEmail)}</a>` : ''
    }<p>Jam kerja, ${perusahaan.jamKerja}.</p></div></div>` +
    `<div class="bawah"><p>HYDROMART, halal dan higienis.</p>${ctx.termsUrl ? `<a href="${esc(ctx.termsUrl)}">Syarat penggunaan</a>` : ''}${ctx.privacyUrl ? `<a href="${esc(ctx.privacyUrl)}">Kebijakan privasi</a>` : ''}</div></div></footer>`
  );
};

type Shell = { depot?: Depot; script?: { aiOrigin: string }; mode: SiteMode; slug: string; path: string; title: string; description: string; indexable: boolean; origin: string | null; body: string; footerCtx: FooterCtx };

const script = (o: Shell): string => {
  const base = basePath(o.mode);
  return o.script ? `<script src="${base}/skrip/${SCRIPT_FILE}" defer data-hit="${base}/_hit" data-slug="${esc(o.slug)}" data-ai="${esc(o.script.aiOrigin)}"></script>` : '';
};

/** What Google reads to show the brand by name and logo: the company on every page, the site's name on the front page, the only place it is read. */
const brandData = (origin: string, path: string): object[] => [
  { '@type': 'Organization', '@id': `${origin}/#perusahaan`, name: 'HYDROMART', legalName: perusahaan.nama, url: `${origin}/`, logo: `${origin}/brand/${ICON_FILE}`, sameAs: [toko, instagram] },
  ...(path === '/' ? [{ '@type': 'WebSite', name: 'HYDROMART', alternateName: ['Hydromart', 'Depot HYDROMART'], url: `${origin}/`, inLanguage: 'id', publisher: { '@id': `${origin}/#perusahaan` } }] : []),
];

/** What Google reads to show one depot: its address, its place on the map and its hours. */
const depotData = (origin: string, d: Depot): object => ({
  '@type': 'LocalBusiness',
  '@id': `${origin}${depotPath(d)}#depot`,
  name: `Depot HYDROMART ${d.nama}`,
  url: `${origin}${depotPath(d)}`,
  image: `${origin}/brand/${(d.foto && photoAt(d.foto)?.file) ?? ICON_FILE}`,
  address: {
    '@type': 'PostalAddress',
    streetAddress: [d.jalan, d.daerah].filter(Boolean).join(', '),
    addressLocality: d.kota,
    ...(d.pos ? { postalCode: d.pos } : {}),
    addressCountry: 'ID',
  },
  geo: { '@type': 'GeoCoordinates', latitude: d.lat, longitude: d.lng },
  openingHoursSpecification: {
    '@type': 'OpeningHoursSpecification',
    dayOfWeek: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
    opens: jam.buka.replace('.', ':'),
    closes: jam.tutup.replace('.', ':'),
  },
  parentOrganization: { '@id': `${origin}/#perusahaan` },
});

/** The whole document around a page body: head (title, description, robots, canonical, Open Graph, Organization), the shell, one inline style. */
function shell(o: Shell): string {
  const url = o.origin ? `${o.origin}${o.path}` : null;
  const ld = o.origin ? `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@graph': [...brandData(o.origin, o.path), ...(o.depot ? [depotData(o.origin, o.depot)] : [])] })}</script>` : '';
  const preload = [DISPLAY_FONT, TEXT_FONT].map((f) => `<link rel="preload" as="font" type="font/woff2" href="${basePath(o.mode)}/font/${f.file}" crossorigin>`).join('');
  return (
    `<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<link rel="icon" type="image/png" sizes="192x192" href="${basePath(o.mode)}/brand/${ICON_FILE}">${preload}` +
    `<title>${esc(o.title)}</title><meta name="description" content="${esc(o.description)}">` +
    `<meta name="robots" content="${o.indexable ? 'index,follow' : 'noindex,nofollow'}">` +
    (url ? `<link rel="canonical" href="${esc(url)}"><meta property="og:url" content="${esc(url)}">` : '') +
    `<meta property="og:type" content="website"><meta property="og:locale" content="id_ID"><meta property="og:site_name" content="${BRAND}">` +
    `<meta property="og:title" content="${esc(o.title)}"><meta property="og:description" content="${esc(o.description)}">${ld}<style>${cssFor(o.mode)}</style></head>` +
    `<body><a class="lompat" href="#isi">Lewati ke isi</a>${header(o.mode, o.slug, !!o.depot)}<main id="isi">${o.body}</main>${footer({ ...o.footerCtx, mode: o.mode })}${script(o)}</body></html>`
  );
}

/** One page. The path is the public path of the page ("/" or "/peluang"), for the canonical link. */
export function renderPage(ctx: RenderCtx, path: string): string {
  const preview = ctx.mode === 'preview' ? '<p class="pratinjau">Pratinjau: halaman ini belum tayang dan tidak diindeks.</p>' : '';
  return shell({
    mode: ctx.mode,
    slug: ctx.page.slug,
    path,
    title: ctx.page.metaTitle,
    description: ctx.page.metaDescription,
    indexable: ctx.indexable,
    origin: ctx.origin,
    depot: ctx.depot,
    body: preview + (ctx.depot ? depotDetail(ctx, ctx.depot) : BODY[ctx.page.slug as PageSlug](ctx)),
    footerCtx: ctx,
    script: ctx.script ? { aiOrigin: ctx.aiOrigin ?? '' } : undefined,
  });
}

/** The 404 and 503 pages: the same shell, no script, never indexed. */
export const messagePage = (mode: Exclude<SiteMode, 'off'>, title: string, text: string, ctx: FooterCtx): string =>
  shell({ mode, slug: '', path: '/', title: `${title} | ${BRAND}`, description: text, indexable: false, origin: null, body: hero('h-pesan', '', `<h1>${esc(title)}</h1><p class="lead">${esc(text)}</p>`), footerCtx: ctx });
