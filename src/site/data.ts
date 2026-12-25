// AI-15: what the site reads. Live pages come from the view site_live_pages, one of the two things the site service's
// database role may SELECT; the preview in the staff container reads the newest version of a page from the tables. Never a staff table, never a person id. The words and numbers of a page are code
// (body/, content.ts): its row gives the title and description, and a LIVE version means the page is up.
import { prisma } from '@/lib/db';

import type { SiteMode } from './mode';
import { CODE_PAGES, pageBySlug } from './pages';
import type { PageData } from './parts';

type PageRow = { slug: string; title: string; meta_title: string; meta_description: string };

/** The page to show, or null when it has no version to show (live: no LIVE version; preview: none left). A page of code alone is always there. */
export async function loadPage(mode: Exclude<SiteMode, 'off'>, slug: string): Promise<PageData | null> {
  const meta = pageBySlug(slug)?.meta;
  if (meta) return { slug, ...meta };
  const rows =
    mode === 'live'
      ? await prisma.$queryRaw<PageRow[]>`SELECT slug, title, meta_title, meta_description FROM site_live_pages WHERE slug = ${slug}`
      : await prisma.$queryRaw<PageRow[]>`
          SELECT p.slug, v.title, v.meta_title, v.meta_description
          FROM site_pages p JOIN site_page_versions v ON v.page_id = p.id
          WHERE p.slug = ${slug} AND v.status <> 'RETIRED' ORDER BY v.number DESC LIMIT 1`;
  const row = rows[0];
  return row ? { slug: row.slug, title: row.title, metaTitle: row.meta_title, metaDescription: row.meta_description } : null;
}

/** The slugs the sitemap lists, with the WIB day each went live (live) or null (preview lists every page); a page of code alone has no day. */
export async function loadSitemap(mode: Exclude<SiteMode, 'off'>): Promise<{ slug: string; lastmod: string | null }[]> {
  const rows =
    mode === 'live'
      ? await prisma.$queryRaw<{ slug: string; lastmod: string }[]>`SELECT slug, to_char(timezone('Asia/Jakarta', live_from), 'YYYY-MM-DD') AS lastmod FROM site_live_pages`
      : await prisma.$queryRaw<{ slug: string; lastmod: string | null }[]>`SELECT slug, NULL AS lastmod FROM site_pages`;
  return [...rows.map((r) => ({ slug: r.slug, lastmod: r.lastmod })), ...CODE_PAGES.map((p) => ({ slug: p.slug, lastmod: null }))];
}
