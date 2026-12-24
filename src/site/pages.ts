// The fixed pages of the site (staff create none). The slug is the database row, the path is where the public reaches it
// (under /situs in preview), the label is the navigation name of the staff screens.
// The words and numbers of a page are code (src/site/body, src/site/content.ts). Its database row says two things only:
// the title and description search engines see, and whether the page is up (a LIVE version). A page with `meta` has no row:
// it carries its own title and description and is up whenever the site is.
export type PageMeta = { title: string; metaTitle: string; metaDescription: string };
type SitePage = { slug: string; path: string; nav: string; meta?: PageMeta };

export const PAGES = [
  { slug: 'beranda', path: '/', nav: 'Beranda' },
  { slug: 'tentang', path: '/tentang', nav: 'Tentang Indowater' },
  { slug: 'peluang', path: '/peluang', nav: 'Peluang & Paket' },
  { slug: 'faq', path: '/faq', nav: 'FAQ' },
  { slug: 'konsultasi', path: '/konsultasi', nav: 'Konsultasi' },
  { slug: 'kelola', path: '/kelola', nav: 'Tentang Kelola' },
  { slug: 'depot', path: '/depot', nav: 'Depot kami' },
  {
    slug: 'galeri',
    path: '/galeri',
    nav: 'Galeri',
    meta: { title: 'Galeri', metaTitle: 'Galeri | Hydromart', metaDescription: 'Lihat depot HYDROMART, peralatannya, dan kegiatan tim kami dari dekat.' },
  },
] as const satisfies readonly SitePage[];
export type PageSlug = (typeof PAGES)[number]['slug'];

export const pageBySlug = (slug: string): SitePage | undefined => PAGES.find((p) => p.slug === slug);
/** The pages that live in code alone. */
export const CODE_PAGES: readonly SitePage[] = PAGES.filter((p: SitePage) => p.meta);
