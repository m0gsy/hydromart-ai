// The pieces the pages of the site share, as strings of HTML: links, icons, the waves and rings, buttons, the photo slot
// and the consultation band. Pure functions; every colour an inline drawing uses is a token of the site (theme.ts).
import { perusahaan } from './content';
import type { Depot } from './depots';
import { basePath, type SiteMode } from './mode';
import type { PageMeta } from './pages';
import { photoAt, type PhotoPlace } from './photos';
import { THEME as t } from './theme';

export type PageData = PageMeta & { slug: string };
export type RenderCtx = {
  mode: Exclude<SiteMode, 'off'>;
  page: PageData;
  /** Set on the page of one depot, which is a page of "/depot": the same slug, so its visits count there. */
  depot?: Depot;
  /** Public origin from SITE_URL, or null (then there is no canonical link). */
  origin: string | null;
  indexable: boolean;
  /** Digits only, country code first (LEAD_FORM_WA_NUMBER), or null. */
  waNumber: string | null;
  privacyUrl: string | null;
  /** The terms-of-use address (TERMS_URL), or null: the footer link shows only when it is set. */
  termsUrl?: string | null;
  contactEmail: string | null;
  /** Load the site script (view count, WhatsApp clicks, the form, the depot filter). False in the staff preview, which must not count. */
  script?: boolean;
  /** Origin of the AI web the script talks to (SITE_AI_ORIGIN); blank is the page's own origin (staging preview). */
  aiOrigin?: string;
};
/** What a page body needs to know about where it is served. */
export type BodyCtx = Pick<RenderCtx, 'mode' | 'waNumber' | 'privacyUrl' | 'contactEmail' | 'script'>;

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ESC[c] ?? c);

/** Where a page is reached from this mode: "/situs/peluang" in preview, "/peluang" on the site host. A "/#anchor" is an anchor of the Beranda. */
export const hrefTo = (mode: SiteMode, path: string): string => {
  if (path === '/') return basePath(mode) || '/';
  return path.startsWith('/#') ? `${basePath(mode) || '/'}${path.slice(1)}` : `${basePath(mode)}${path}`;
};

const WA_ORIGIN = 'https://wa.me/';
export const waHref = (number: string): string => esc(WA_ORIGIN + number);
/** 6281297381465 as people read it here: 0812 9738 1465. */
export const waText = (number: string): string => number.replace(/^62/, '0').replace(/(\d{4})(?=\d)/g, '$1 ');

// A plain address: no space, query, fragment or percent escape that could change what mailto: opens.
const EMAIL = /^[A-Za-z0-9._+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/;
export const emailOk = (v: string | null): v is string => v !== null && EMAIL.test(v);

/** A line icon on the 24 px grid; decorative, so the text beside it carries the meaning. */
const icon = (size: number, stroke: string, width: number, body: string): string =>
  `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${stroke}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
export const check = (size: number, stroke: string): string => icon(size, stroke, 2.5, '<path d="M5 12.5l4.5 4.5L19 7.5"/>');
export const info = (): string => icon(28, t.blue, 2, '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>');
export const pin = (): string => icon(24, t.blue, 2, '<path d="M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11z"/><circle cx="12" cy="10" r="2.5"/>');
export const sheet = (): string => icon(44, t.blue, 1.8, '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M9 13h6M9 17h6"/>');
export const download = (): string => icon(22, 'currentColor', 2.2, '<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>');
export const big = (body: string): string => icon(48, 'currentColor', 1.8, body);
const chat = (): string => icon(24, 'currentColor', 2, '<path d="M4 20l1.4-4.2A8 8 0 1 1 8.6 19L4 20z"/>');

/** The four rings behind a blue opening; `at` is the class that places them. */
export const rings = (at = ''): string =>
  `<svg class="cincin${at ? ` ${at}` : ''}" aria-hidden="true" viewBox="0 0 800 800">${[130, 210, 290, 370].map((r) => `<circle cx="400" cy="400" r="${r}"/>`).join('')}</svg>`;
/** The wave that closes a blue opening. */
export const wave = (): string =>
  `<svg class="ombak" aria-hidden="true" viewBox="0 0 1440 90" preserveAspectRatio="none"><path d="M0 30c160-40 320-40 480 0s320 40 480 0 320-40 480 0v60H0z" fill="${t.wave}" fill-opacity=".55"/><path d="M0 50c160-36 320-36 480 0s320 36 480 0 320-36 480 0v40H0z" fill="${t.page}"/></svg>`;
/** The wave that opens a blue band, in the colour of the section above it. */
export const waveInto = (above: string): string =>
  `<svg class="ombak" aria-hidden="true" viewBox="0 0 1440 90" preserveAspectRatio="none"><path d="M0 0h1440v36c-160 40-320 40-480 0s-320-40-480 0-320 40-480 0z" fill="${above}"/></svg>`;

/** A blue opening: the rings, the content, the wave. */
export const hero = (kind: string, ringsAt: string | null, body: string): string =>
  `<section class="hero ${kind}">${ringsAt === null ? '' : rings(ringsAt)}<div class="w">${body}</div>${wave()}</section>`;

export const button = (ctx: { mode: SiteMode }, look: string, path: string, label: string): string => `<a class="btn ${look}" href="${esc(hrefTo(ctx.mode, path))}">${label}</a>`;
export const consult = (ctx: { mode: SiteMode }, look = 'hijau'): string => button(ctx, look, '/konsultasi', 'Jadwalkan konsultasi');
/** The WhatsApp button (the script counts its clicks), or nothing when no number is set. */
export const waButton = (ctx: Pick<BodyCtx, 'waNumber'>, look = 'putih'): string =>
  ctx.waNumber ? `<a class="btn ${look}" data-wa href="${waHref(ctx.waNumber)}" rel="noopener noreferrer">${chat()}Lanjut di WhatsApp</a>` : '';

/**
 * The photo of a place, or nothing while it has not arrived (photos.ts): no stock picture, no generated one, no empty frame.
 * `first` is for the photo a visitor sees before scrolling: it loads at once, the others when they come near.
 * ponytail: one size per photo (the largest is 180 KB); add srcset if phones ever load slowly.
 */
export const photo = (ctx: Pick<BodyCtx, 'mode'>, place: PhotoPlace, look: string, first = false): string => {
  const p = photoAt(place);
  return p ? `<img class="foto ${look}" src="${basePath(ctx.mode)}/brand/${p.file}" width="${p.w}" height="${p.h}" alt="${esc(p.alt)}" ${first ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async">` : '';
};

export const checks = (items: readonly string[], size: number, stroke: string): string => items.map((i) => `<li>${check(size, stroke)}<span>${esc(i)}</span></li>`).join('');
/** The line that must stand wherever a price or a share does. */
export const noPromise = (more = ''): string =>
  `<p class="penafian">${info()}<span><strong>Kami tidak menjanjikan hasil usaha.</strong> Hasil tiap depot berbeda, bergantung pada lokasi dan pengelolaan.${more ? ` ${more}` : ''}</span></p>`;

/** The consultation band before the footer; `above` is the colour of the section it follows. */
export const ctaBand = (ctx: BodyCtx, above: string): string =>
  `<section class="ajak">${waveInto(above)}<div class="w"><div><h2>Ceritakan rencana Anda.</h2><p>Konsultasi tanpa biaya dan tanpa kewajiban. Tim kami menghubungi Anda pada jam kerja, ${perusahaan.jamKerja}.</p></div><div class="aksi">${consult(ctx)}${waButton(ctx)}</div></div></section>`;
