// AI-15: robots.txt and sitemap.xml. Search engines are let in only on the live site with SITE_INDEXABLE=1 and a
// known public origin; everywhere else the file says no (and every page carries noindex).
import { esc } from './render';

export const robotsTxt = (indexable: boolean, origin: string | null): string =>
  indexable && origin ? `User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n` : 'User-agent: *\nDisallow: /\n';

/** The live pages with the day each went live (WIB), as the sitemap protocol writes them. */
export const sitemapXml = (origin: string, pages: readonly { path: string; lastmod: string | null }[]): string =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${pages
    .map((p) => `<url><loc>${esc(origin + p.path)}</loc>${p.lastmod ? `<lastmod>${p.lastmod}</lastmod>` : ''}</url>`)
    .join('\n')}\n</urlset>\n`;
