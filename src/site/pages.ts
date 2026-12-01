// AI-15: the seven fixed (AK-5a added depot) pages of the site (staff create none in v1). The slug is the database row, the path is
// where the public reaches it (under /situs in preview), the label is the navigation name.
export const PAGES = [
  { slug: 'beranda', path: '/', nav: 'Beranda' },
  { slug: 'tentang', path: '/tentang', nav: 'Tentang Indowater' },
  { slug: 'peluang', path: '/peluang', nav: 'Peluang & Paket' },
  { slug: 'faq', path: '/faq', nav: 'FAQ' },
  { slug: 'konsultasi', path: '/konsultasi', nav: 'Konsultasi' },
  { slug: 'kelola', path: '/kelola', nav: 'Tentang Kelola' },
  { slug: 'depot', path: '/depot', nav: 'Depot kami' },
] as const;
export type PageSlug = (typeof PAGES)[number]['slug'];

export const pageBySlug = (slug: string) => PAGES.find((p) => p.slug === slug);
