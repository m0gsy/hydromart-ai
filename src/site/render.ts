// AI-15: the public pages as strings. Pure functions, no React and no client runtime: the page is HTML plus one
// inlined stylesheet plus one small script file (script.ts: hit counts and the Konsultasi form), no framework.
// Everything a person typed is escaped; a number reaches the page only through a registry claim (CLAIM, FIGURE).
import { COMPANY_FACT_KEYS, LEGAL_REQUIRED } from '@/lib/claims/rules';
import { CAPITAL, START_PLAN } from '@/lib/crm/labels';
import { FORM_CONSENT_TEXT, FORM_CONSENT_VERSION } from '@/lib/leads/consent-text';
import { longDate } from '@/lib/read/format';

import type { Block, StepItem } from './blocks';
import { cssFor } from './css';
import { FONT_FILE, LOGO_FILES } from './assets';
import { basePath, type SiteMode } from './mode';
import { SCRIPT_FILE } from './script';

export type SiteClaim = {
  id: string;
  text: string;
  category: string;
  figureKey: string | null;
  validFrom: string;
  validTo: string | null;
  /** claim_legal_state on the day: NONE, CLEARED, CHANGES, NOT_CLEARED, EXPIRED; or SITE_RISK (no review, the owner's current site risk acceptance: counts as cleared). */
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
  /** The terms-of-use address (TERMS_URL), or null: the footer link shows only when it is set. */
  termsUrl?: string | null;
  contactEmail: string | null;
  /** Load the site script (view count, WhatsApp clicks, the Konsultasi form). False in the staff preview, which must not count. */
  script?: boolean;
  /** Origin of the AI web the script talks to (SITE_AI_ORIGIN); blank is the page's own origin (staging preview). */
  aiOrigin?: string;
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
  const uncleared = LEGAL_REQUIRED({ category: claim.category, figureKey: claim.figureKey }) && claim.legalState !== 'CLEARED' && claim.legalState !== 'SITE_RISK';
  // A missing number is safer than a wrong one: the live site omits it; the preview shows it with a note.
  return uncleared && ctx.mode === 'live' ? null : { claim, note: uncleared };
}

export const claimBlock = (c: SiteClaim, note: boolean): string =>
  `<p class="angka">${esc(c.text)}${note ? '<span class="catatan">Belum ditinjau hukum (hanya terlihat di pratinjau).</span>' : ''}</p>`;
export const faq = (items: { q: string; a: string }[]): string =>
  items.map((x) => `<details><summary>${esc(x.q)}</summary><p>${lines(x.a)}</p></details>`).join('');
export const steps = (items: StepItem[]): string =>
  items.every((i) => typeof i === 'string')
    ? `<ol class="langkah">${items.map((i) => `<li>${esc(i as string)}</li>`).join('')}</ol>`
    : `<ol class="kartu-langkah">${items
        .map((i) => (typeof i === 'string' ? `<li class="kartu"><div><p>${esc(i)}</p></div></li>` : `<li class="kartu"><div><h3>${esc(i.title)}</h3><p>${esc(i.text)}</p></div></li>`))
        .join('')}</ol>`;

// The WhatsApp mark, drawn inline as the site draws everything else (no image request); decorative, the label names the link.
const WA_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2c-1.5 0-3-.4-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.200Zm4.500-6.100c-.2-.1-1.500-.7-1.700-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.200-.3.200-.5.100-1.500-.7-2.400-1.300-3.300-2.800-.2-.3.200-.3.700-1.200.1-.2 0-.3 0-.5l-.8-1.800c-.2-.5-.4-.4-.6-.4h-.5c-.2 0-.5.100-.7.300-.8.800-1 1.600-.9 2.500.3 1.100.9 2.100 1.700 3 1.400 1.600 3 2.500 5 3.100.6.200 1.100.2 1.600.1.600-.1 1.500-.6 1.700-1.200.2-.6.2-1.100.1-1.200l-.5-.2Z"/></svg>';
const waLink = (number: string, label = 'Chat WhatsApp'): string =>
  `<a class="tombol kedua" data-wa href="${esc(WA_ORIGIN + number)}" rel="noopener noreferrer">${label === 'Lanjut di WhatsApp' ? WA_ICON : ''}${esc(label)}</a>`;

/** The Konsultasi form: hidden until the script has a token; closed copy and no-JavaScript copy beside it. The WhatsApp button never depends on the form. */
export function konsultasi(ctx: Pick<RenderCtx, 'waNumber' | 'privacyUrl'>, bare = false): string {
  const input = (name: string, label: string, extra = ''): string =>
    `<div class="isian"><label for="f-${name}">${label}</label><input id="f-${name}" name="${name}" aria-describedby="e-${name}" ${extra}><p class="galat" id="e-${name}" hidden></p></div>`;
  const select = (name: string, label: string, options: Record<string, string>, chosen: string): string =>
    `<div class="isian"><label for="f-${name}">${label}</label><select id="f-${name}" name="${name}" aria-describedby="e-${name}">${Object.entries(options)
      .map(([v, t]) => `<option value="${esc(v)}"${v === chosen ? ' selected' : ''}>${esc(t)}</option>`)
      .join('')}</select><p class="galat" id="e-${name}" hidden></p></div>`;
  // Lokasi depot: required, no radio chosen at first (the server refuses "not answered").
  const ownership =
    `<div class="isian"><fieldset id="f-locationOwnership" tabindex="-1" aria-describedby="e-locationOwnership"><legend>Lokasi depot</legend>` +
    ([['OWNED', 'Sudah punya lokasi milik sendiri'], ['RENTED', 'Akan menyewa lokasi'], ['NONE', 'Belum punya lokasi']] as const)
      .map(([v, t]) => `<label class="cek"><input type="radio" name="locationOwnership" value="${v}"><span>${esc(t)}</span></label>`)
      .join('') +
    `</fieldset><p class="galat" id="e-locationOwnership" hidden></p></div>`;
  const body =
    `<noscript><p class="catatan">Formulir ini memerlukan JavaScript. Aktifkan JavaScript, atau hubungi kami lewat WhatsApp.</p></noscript>` +
    `<div id="konsul-tutup" hidden><h3>Formulir belum dibuka.</h3><p>Pendaftaran calon mitra Hydromart belum dibuka. Silakan kembali lagi nanti.</p></div>` +
    `<p id="konsul-status" class="catatan" role="alert" tabindex="-1" hidden></p>` +
    `<form id="konsul-form" data-v="${esc(FORM_CONSENT_VERSION)}" novalidate hidden>` +
    input('fullName', 'Nama lengkap', 'autocomplete="name" maxlength="120"') +
    input('phone', 'Nomor WhatsApp', 'type="tel" inputmode="tel" autocomplete="tel" maxlength="20" placeholder="08xx xxxx xxxx"') +
    input('locationText', 'Kecamatan dan kota rencana depot', 'maxlength="120" minlength="3" autocomplete="off" placeholder="Contoh: Setu, Kab. Bekasi"') +
    ownership +
    select('capitalRange', 'Perkiraan dana', CAPITAL, 'UNKNOWN') +
    select('startPlan', 'Rencana mulai', START_PLAN, 'UNDECIDED') +
    `<div class="sembunyi" aria-hidden="true"><label for="f-kantor_url">Kantor</label><input id="f-kantor_url" name="kantor_url" tabindex="-1" autocomplete="off"></div>` +
    `<div class="isian"><label class="cek ats" for="f-consent"><input type="checkbox" id="f-consent" name="consent" aria-describedby="e-consent"><span>${esc(FORM_CONSENT_TEXT)}</span></label>` +
    (ctx.privacyUrl ? `<p><a href="${esc(ctx.privacyUrl)}">Kebijakan privasi</a></p>` : '') +
    `<p class="galat" id="e-consent" hidden></p></div>` +
    // One action row inside the card, then the hours note; the page-level WhatsApp button below the form shows only while the form is hidden (closed, failed, no JavaScript).
    `<div class="aksi-form"><button class="tombol" type="submit" name="kirim">Jadwalkan konsultasi</button>${ctx.waNumber ? waLink(ctx.waNumber, 'Lanjut di WhatsApp') : ''}</div>` +
    `<p class="nota">Tim kami menghubungi Anda pada jam kerja, 08.00 s.d. 17.00 WIB.</p></form>` +
    (ctx.waNumber ? `<p id="konsul-wa">${waLink(ctx.waNumber, 'Lanjut di WhatsApp')}</p>` : '');
  // bare: the form sits inside a section the page's own blocks opened (the Beranda's #kontak), with that section's heading.
  return bare ? body : `<section id="konsul" aria-labelledby="konsul-judul"><h2 id="konsul-judul">Isi formulir konsultasi</h2>${body}</section>`;
}

function cta(kind: string, ctx: RenderCtx): string {
  if (kind === 'WA') {
    return ctx.waNumber ? waLink(ctx.waNumber) : '';
  }
  return kind === 'PELUANG'
    ? `<a class="tombol kedua" href="${esc(hrefTo(ctx.mode, '/peluang'))}">Lihat peluang dan paket</a>`
    : `<a class="tombol" href="${esc(hrefTo(ctx.mode, '/konsultasi'))}">Konsultasi gratis</a>`;
}

const consultHref = (mode: SiteMode): string => `${hrefTo(mode, '/')}#kontak`;

/**
 * The blocks as HTML, grouped into sections: whatever comes before the first level-2 heading is the first section, and each
 * level-2 heading opens the next (its `id` is the anchor). `lead` opens the first section, `tail` goes inside the last one
 * (the Beranda's form). Plus the prospectus line when a figure from a registered version was shown.
 */
export function blocksHtml(ctx: RenderCtx, o: { lead?: string; tail?: string } = {}): string {
  const labels: { label: string; issued: string | null }[] = [];
  /** The registry sentence of a CLAIM or FIGURE, or null when it must be left out; figures also feed the prospectus line. */
  const shown = (b: Block): { claim: SiteClaim; note: boolean } | null => {
    const r = resolveClaim(b, ctx);
    if (r && b.type === 'FIGURE' && r.claim.prospectusLabel && !labels.some((l) => l.label === r.claim.prospectusLabel)) {
      labels.push({ label: r.claim.prospectusLabel, issued: r.claim.prospectusIssuedOn });
    }
    return r;
  };
  const byId = (claimId: string | undefined): string => {
    const r = claimId ? shown({ type: 'CLAIM', claimId }) : null;
    return r ? claimBlock(r.claim, r.note) : '';
  };
  const sections: string[] = [];
  let open = o.lead ?? '';
  let anchor = '';
  const close = () => {
    if (open) sections.push(`<section${anchor ? ` id="${esc(anchor)}"` : ''}>${open}</section>`);
    open = '';
    anchor = '';
  };
  for (const b of ctx.page.blocks) {
    if (b.type === 'HEADING' && b.level === 2 && open) close();
    switch (b.type) {
      case 'HEADING':
        if (b.level === 2) anchor = b.id ?? '';
        open += `<h${b.level}>${esc(b.text)}</h${b.level}>`;
        break;
      case 'HERO':
        open += `<div class="hero"><h1>${esc(b.title)}</h1><p class="lead">${lines(b.text)}</p><p class="aksi"><a class="tombol" href="${esc(consultHref(ctx.mode))}">Jadwalkan konsultasi</a>${
          ctx.waNumber ? waLink(ctx.waNumber, 'Lanjut di WhatsApp') : ''
        }</p>${byId(b.claimId)}</div>`;
        break;
      case 'PARAGRAPH':
        open += `<p>${lines(b.text)}</p>`;
        break;
      case 'LIST':
        open += `<ul>${b.items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`;
        break;
      case 'STEPS':
        open += steps(b.items);
        break;
      case 'FAQ':
        open += faq(b.items);
        break;
      case 'CARDS':
        open += `<div class="kartu-grid">${b.items.map((c) => `<article class="kartu"><h3>${esc(c.title)}</h3><p>${esc(c.text)}</p>${byId(c.claimId)}</article>`).join('')}</div>`;
        break;
      case 'TABLE':
        open += `<div class="tabel"><table>${b.caption ? `<caption>${esc(b.caption)}</caption>` : ''}<thead><tr>${b.columns.map((c) => `<th scope="col">${esc(c)}</th>`).join('')}</tr></thead><tbody>${b.rows
          .map(
            (r) =>
              `<tr><th scope="row">${esc(r.label)}</th>${r.cells
                .map((c, k) => {
                  const f = shown({ type: 'FIGURE', figureKey: c.figureKey });
                  return `<td data-k="${esc(b.columns[k + 1] ?? '')}">${f ? esc(f.claim.text) + (f.note ? '<span class="catatan">Belum ditinjau hukum (hanya terlihat di pratinjau).</span>' : '') : 'Belum tersedia'}</td>`;
                })
                .join('')}</tr>`,
          )
          .join('')}</tbody></table></div>`;
        break;
      case 'CTA':
        open += cta(b.kind, ctx);
        break;
      default: {
        const r = shown(b);
        if (r) open += claimBlock(r.claim, r.note);
      }
    }
  }
  if (o.tail) open += o.tail;
  close();
  const first = labels[0];
  const source = first
    ? `<p class="sumber">Angka mengikuti prospektus versi ${esc(labels.map((l) => l.label).join(' dan '))}${first.issued ? `, berlaku sejak ${esc(longDate(first.issued))}` : ''}. Bukan jaminan hasil; hasil tiap depot berbeda.</p>`
    : '';
  // The prospectus line closes the last section (a plain page has one section, so it stays under its figures).
  return source ? sections.join('').replace(/<\/section>$/, `${source}</section>`) : sections.join('');
}

const NAV = [
  ['Cara kerja', '/#cara-kerja'],
  ['Paket', '/#paket'],
  ['Prospektus', '/#prospektus'],
  ['Depot kami', '/depot'],
  ['Kontak', '/#kontak'],
] as const;
const navHref = (mode: SiteMode, to: string): string => (to.startsWith('/#') ? `${hrefTo(mode, '/')}${to.slice(1)}` : hrefTo(mode, to));

export const header = (mode: SiteMode, slug: string): string => {
  const links = NAV.map(([label, to]) => `<a href="${esc(navHref(mode, to))}"${to === '/depot' && slug === 'depot' ? ' aria-current="page"' : ''}>${esc(label)}</a>`).join('');
  const base = basePath(mode);
  const png = (f: string): string => `${base}/brand/${f}`;
  return (
    `<header class="kepala"><nav aria-label="Utama"><a class="merek" href="${esc(hrefTo(mode, '/'))}"><img src="${png(LOGO_FILES[0])}" srcset="${png(LOGO_FILES[0])} 234w, ${png(LOGO_FILES[1])} 466w" sizes="164px" width="164" height="28" alt="HYDROMART"></a>` +
    `<span class="nav-d">${links}</span><a class="tombol" href="${esc(consultHref(mode))}">Jadwalkan konsultasi</a>` +
    `<details class="menu"><summary>Menu</summary><div>${links}</div></details></nav></header>`
  );
};

// A plain address: no space, query, fragment or percent escape that could change what mailto: opens.
const EMAIL = /^[A-Za-z0-9._+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/;
/** The claims a footer line may carry, by figure key: the line shows only when the registry holds the claim approved and valid (never a placeholder). */
export const FOOTER_KEYS = COMPANY_FACT_KEYS;
export type FooterCtx = Pick<RenderCtx, 'privacyUrl' | 'contactEmail'> & Partial<Pick<RenderCtx, 'termsUrl' | 'claims' | 'today'>> & { mode?: SiteMode };
export const footer = (ctx: FooterCtx): string => {
  const mode: SiteMode = ctx.mode ?? 'live';
  const line = (figureKey: string): string => {
    const r = resolveClaim({ type: 'FIGURE', figureKey }, { claims: ctx.claims ?? [], today: ctx.today ?? '', mode: mode === 'preview' ? 'preview' : 'live' });
    return r ? ` ${esc(r.claim.text)}` : '';
  };
  const links = [
    ctx.privacyUrl ? `<a href="${esc(ctx.privacyUrl)}">Kebijakan privasi</a>` : '',
    ctx.termsUrl ? `<a href="${esc(ctx.termsUrl)}">Syarat penggunaan</a>` : '',
    `<a href="${esc(hrefTo(mode, '/tentang'))}">Tentang Indowater</a>`,
    `<a href="${esc(hrefTo(mode, '/kelola'))}">Tentang Kelola</a>`,
    `<a href="${esc(hrefTo(mode, '/faq'))}">FAQ</a>`,
  ].filter(Boolean);
  return (
    `<footer class="kaki"><div><p><strong>PT Indowater Air Minum</strong></p><p>Pemberi waralaba HYDROMART.${line(FOOTER_KEYS[0])}${line(FOOTER_KEYS[1])}</p>` +
    `<p>Depot dikelola PT Hydromart Kelola Profesional dan mitra waralaba.</p><p class="tautan">${links.join('')}</p>${
      ctx.contactEmail && EMAIL.test(ctx.contactEmail) ? `<p>Kontak: <a href="mailto:${esc(ctx.contactEmail)}">${esc(ctx.contactEmail)}</a></p>` : ''
    }</div></footer>`
  );
};

type Shell = { script?: { aiOrigin: string }; mode: SiteMode; slug: string; path: string; title: string; description: string; indexable: boolean; origin: string | null; body: string; footerCtx: FooterCtx };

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
    `<link rel="preload" as="font" type="font/woff2" href="${basePath(o.mode)}/font/${FONT_FILE}" crossorigin>` +
    `<title>${esc(o.title)}</title><meta name="description" content="${esc(o.description)}">` +
    `<meta name="robots" content="${o.indexable ? 'index,follow' : 'noindex,nofollow'}">` +
    (url ? `<link rel="canonical" href="${esc(url)}"><meta property="og:url" content="${esc(url)}">` : '') +
    `<meta property="og:type" content="website"><meta property="og:locale" content="id_ID"><meta property="og:site_name" content="${BRAND}">` +
    `<meta property="og:title" content="${esc(o.title)}"><meta property="og:description" content="${esc(o.description)}">${ld}<style>${cssFor(o.mode)}</style></head>` +
    `<body><a class="lompat" href="#isi">Lewati ke isi</a>${header(o.mode, o.slug)}<main id="isi">${o.body}</main>${footer({ ...o.footerCtx, mode: o.mode })}${script(o)}</body></html>`
  );
}

/** One page. The path is the public path of the page ("/" or "/peluang"), for the canonical link. */
export function renderPage(ctx: RenderCtx, path: string): string {
  const preview = ctx.mode === 'preview' ? '<p class="catatan">Pratinjau: halaman ini belum tayang dan tidak diindeks.</p>' : '';
  // A page that opens with the HERO carries its own h1; any other page gets its title as the h1.
  const h1 = ctx.page.blocks[0]?.type === 'HERO' ? '' : `<h1>${esc(ctx.page.title)}</h1>`;
  return shell({
    mode: ctx.mode,
    slug: ctx.page.slug,
    path,
    title: ctx.page.metaTitle,
    description: ctx.page.metaDescription,
    indexable: ctx.indexable,
    origin: ctx.origin,
    body: blocksHtml(ctx, { lead: preview + h1, tail: ctx.page.slug === 'beranda' ? konsultasi(ctx, true) : undefined }) + (ctx.page.slug === 'konsultasi' ? konsultasi(ctx) : ''),
    footerCtx: ctx,
    script: ctx.script ? { aiOrigin: ctx.aiOrigin ?? '' } : undefined,
  });
}

/** The 404 and 503 pages: the same shell, no script, never indexed. */
export const messagePage = (mode: Exclude<SiteMode, 'off'>, title: string, text: string, ctx: FooterCtx): string =>
  shell({ mode, slug: '', path: '/', title: `${title} | ${BRAND}`, description: text, indexable: false, origin: null, body: `<section><h1>${esc(title)}</h1><p>${esc(text)}</p></section>`, footerCtx: ctx });
