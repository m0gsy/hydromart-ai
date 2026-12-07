// The one source of truth for the Desain Akrab navigation: the seven tabs (desktop bar, sub-row and phone menu)
// and the five buttons of the phone's bottom bar. Pure data and functions, so a test can hold every page to it.
// Patterns: "/x" is exactly /x, "/x/**" is /x and everything under it, "[id]" is any one segment.

export type IconName =
  | 'house' | 'storefront' | 'handshake' | 'tray' | 'users-three' | 'monitor-play' | 'file-text' | 'chat-circle-text';

/** What is switched on for this reader: the env flags, and whether the CRM lets them in. */
// A sub-page whose page answers 404 while its switch is off (Video, Reputasi, Dokumen) is hidden with it, never shown as a dead link.
export type NavFlags = {
  wa2: boolean;
  attribution: boolean;
  booking: boolean;
  upsell: boolean;
  video: boolean;
  gbp: boolean;
  invoices: boolean;
  crm: 'full' | 'aggregate' | 'none';
};
export const NO_FLAGS: NavFlags = { wa2: false, attribution: false, booking: false, upsell: false, video: false, gbp: false, invoices: false, crm: 'none' };

export type NavSub = { label: string; href: string };
export type NavTab = { id: TabId; label: string; icon: IconName; href: string; subs: NavSub[] };
export type TabId = 'ringkasan' | 'depot' | 'mitra' | 'inbox' | 'tim-ai' | 'pemasaran' | 'situs';

type Sub = NavSub & { /** The prefix that lights this sub-page; default: its href. */ match?: string; show?: (f: NavFlags) => boolean };
type TabDef = { id: TabId; label: string; icon: IconName; href: (f: NavFlags) => string; routes: string[]; show?: (f: NavFlags) => boolean; subs: Sub[] };

const crmOn = (f: NavFlags) => f.crm !== 'none';
const crmFull = (f: NavFlags) => f.crm === 'full';

const TABS: TabDef[] = [
  // /ringkasan/catatan is opened from the chart's link (the PDF draws no sub-page), so it has a route but no sub-menu entry.
  { id: 'ringkasan', label: 'Ringkasan', icon: 'house', href: () => '/', routes: ['/', '/ringkasan/**', '/kit'], subs: [] },
  { id: 'depot', label: 'Depot', icon: 'storefront', href: () => '/liga', routes: ['/liga', '/depot/**'], subs: [] },
  {
    id: 'mitra',
    label: 'Calon mitra',
    icon: 'handshake',
    href: (f) => (f.crm === 'full' ? '/calon-mitra' : '/calon-mitra/ringkasan'),
    routes: ['/calon-mitra/**', '/dokumen/**'],
    show: crmOn,
    subs: [
      { label: 'Papan', href: '/calon-mitra', show: crmFull },
      { label: 'Ringkasan', href: '/calon-mitra/ringkasan' },
      { label: 'Sumber', href: '/calon-mitra/sumber', show: (f) => f.attribution },
      { label: 'Laporan', href: '/calon-mitra/laporan' },
      { label: 'WhatsApp', href: '/calon-mitra/wa' },
      { label: 'Jadwal', href: '/calon-mitra/jadwal', show: (f) => crmFull(f) && f.booking },
      { label: 'Kode referral', href: '/calon-mitra/kode', show: (f) => crmFull(f) && f.attribution },
      { label: 'Mitra aktif', href: '/calon-mitra/mitra-aktif', show: (f) => f.upsell },
      // ponytail: shown with INVOICES_ENABLED only, because its landing page is the invoice list; point it at /dokumen/templat if quotes ever go on alone.
      { label: 'Dokumen', href: '/dokumen/invoice', match: '/dokumen', show: (f) => crmFull(f) && f.invoices },
      { label: 'Setelan', href: '/calon-mitra/setelan', show: crmFull },
    ],
  },
  { id: 'inbox', label: 'Inbox', icon: 'tray', href: () => '/inbox', routes: ['/inbox', '/cs/**'], subs: [{ label: 'Persetujuan', href: '/inbox' }, { label: 'Inbox CS', href: '/cs', show: (f) => f.wa2 }] },
  {
    id: 'tim-ai',
    label: 'Tim AI',
    icon: 'users-three',
    href: () => '/tim-ai',
    routes: ['/briefing', '/tim-ai/**', '/asisten/**'],
    subs: [{ label: 'Briefing pagi', href: '/briefing' }, { label: 'Agen', href: '/tim-ai' }, { label: 'Asisten', href: '/asisten' }],
  },
  {
    id: 'pemasaran',
    label: 'Pemasaran',
    icon: 'monitor-play',
    href: () => '/konten',
    routes: ['/konten/**', '/video/**', '/klaim/**', '/iklan/**', '/reputasi', '/wilayah', '/data-pasar/**', '/pesaing'],
    subs: [
      { label: 'Konten', href: '/konten' },
      { label: 'Video', href: '/video', show: (f) => f.video },
      { label: 'Klaim', href: '/klaim' },
      { label: 'Iklan', href: '/iklan', show: (f) => f.attribution },
      { label: 'Reputasi', href: '/reputasi', show: (f) => f.gbp },
      { label: 'Wilayah', href: '/wilayah' },
      { label: 'Data pasar', href: '/data-pasar' },
      { label: 'Pesaing', href: '/pesaing' },
    ],
  },
  { id: 'situs', label: 'Situs', icon: 'file-text', href: () => '/kelola-situs', routes: ['/kelola-situs/**'], subs: [{ label: 'Halaman', href: '/kelola-situs' }, { label: 'Statistik', href: '/kelola-situs/statistik' }] },
];

/**
 * Pages that belong to no tab: public pages, sign-in and system routes (/render: the frames the render worker shoots, behind
 * a token). Listed so a test can tell them from a forgotten page.
 */
export const UTILITY_ROUTES = ['/cari', '/health', '/minta-akses', '/keluar', '/masuk/**', '/daftar-mitra/**', '/kebijakan-privasi', '/situs/**', '/dok/**', '/jadwal/**', '/render/**'];

/** Does `path` fall under `pattern`? */
export function matches(pattern: string, path: string): boolean {
  const p = path.length > 1 ? path.replace(/\/+$/, '') : path;
  if (pattern.endsWith('/**')) {
    const base = pattern.slice(0, -3);
    return p === base || p.startsWith(`${base}/`);
  }
  const a = pattern.split('/');
  const b = p.split('/');
  return a.length === b.length && a.every((seg, i) => seg === b[i] || (seg.startsWith('[') && (b[i] ?? '') !== ''));
}

/** The search box is for the internal pages: the public site, the sign-in and the partner form have none. */
export const hasSearch = (path: string): boolean => !['/situs/**', '/daftar-mitra/**', '/kebijakan-privasi', '/masuk/**'].some((r) => matches(r, path));

export const isUtility = (path: string): boolean => UTILITY_ROUTES.some((r) => matches(r, path));

/** The tab a page belongs to, whatever is switched on; null for a utility page. */
export function tabOf(path: string): TabId | null {
  return TABS.find((t) => t.routes.some((r) => matches(r, path)))?.id ?? null;
}

/** Every route pattern of every tab, for the test that holds each page to exactly one tab. */
export const tabRoutes = (): { tab: TabId; route: string }[] => TABS.flatMap((t) => t.routes.map((route) => ({ tab: t.id, route })));

/** The tabs this reader sees, each with the sub-pages they may open. */
export function navFor(f: NavFlags): NavTab[] {
  return TABS.filter((t) => t.show?.(f) ?? true).map((t) => ({
    id: t.id,
    label: t.label,
    icon: t.icon,
    href: t.href(f),
    subs: t.subs.filter((s) => s.show?.(f) ?? true).map(({ label, href }) => ({ label, href })),
  }));
}

/** The sub-page that lights up for `path`: the one with the longest matching prefix. */
export function activeSub(tab: NavTab, path: string): string | null {
  const defs = TABS.find((t) => t.id === tab.id)?.subs ?? [];
  let best: { href: string; len: number } | null = null;
  for (const s of tab.subs) {
    const prefix = defs.find((d) => d.href === s.href)?.match ?? s.href;
    if ((path === prefix || path.startsWith(`${prefix}/`)) && (!best || prefix.length > best.len)) best = { href: s.href, len: prefix.length };
  }
  return best?.href ?? null;
}

export type BarId = 'beranda' | 'mitra' | 'inbox' | 'tim-ai' | 'tanya';
export type BarButton = { id: BarId; label: string; icon: IconName; href: string };
type BarDef = BarButton & { routes: string[]; show?: (f: NavFlags) => boolean };

// Pemasaran and Situs routes light no button; they open from the menu.
const BAR: BarDef[] = [
  { id: 'beranda', label: 'Beranda', icon: 'house', href: '/', routes: ['/', '/liga', '/depot/**'] },
  { id: 'mitra', label: 'Mitra', icon: 'handshake', href: '/calon-mitra', routes: ['/calon-mitra/**', '/dokumen/**'], show: crmOn },
  { id: 'inbox', label: 'Inbox', icon: 'tray', href: '/inbox', routes: ['/inbox', '/cs/**'] },
  { id: 'tim-ai', label: 'Tim AI', icon: 'users-three', href: '/tim-ai', routes: ['/briefing', '/tim-ai/**'] },
  { id: 'tanya', label: 'Tanya', icon: 'chat-circle-text', href: '/asisten', routes: ['/asisten/**'] },
];

/** The bottom bar's buttons for this reader. */
export const barFor = (f: NavFlags): BarButton[] =>
  BAR.filter((b) => b.show?.(f) ?? true).map(({ id, label, icon, href }) => ({ id, label, icon, href: id === 'mitra' && f.crm === 'aggregate' ? '/calon-mitra/ringkasan' : href }));

/** The button that lights up for `path`, or null (Pemasaran, Situs, utility pages). */
export const barOf = (path: string): BarId | null => BAR.find((b) => b.routes.some((r) => matches(r, path)))?.id ?? null;
