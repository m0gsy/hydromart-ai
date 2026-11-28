// AI-15: what the site reads. Live pages come from the two views (site_live_pages, site_live_claims), the only
// things the site service's database role may SELECT; the preview in the staff container reads the newest
// version of a page from the tables. Never a staff table, never a person id.
import { prisma } from '@/lib/db';

import { parseBlocks } from './blocks';
import type { SiteMode } from './mode';
import type { PageData, SiteClaim } from './render';

type PageRow = { slug: string; title: string; meta_title: string; meta_description: string; blocks: unknown };
type ClaimRow = {
  id: string;
  text: string;
  category: string;
  figure_key: string | null;
  valid_from: string;
  valid_to: string | null;
  legal_state: string;
  prospectus_label: string | null;
  prospectus_issued_on: string | null;
};

/** The page to show, or null when it has no version to show (live: no LIVE version; preview: none left) or its blocks are not valid. */
export async function loadPage(mode: Exclude<SiteMode, 'off'>, slug: string): Promise<PageData | null> {
  const rows =
    mode === 'live'
      ? await prisma.$queryRaw<PageRow[]>`SELECT slug, title, meta_title, meta_description, blocks FROM site_live_pages WHERE slug = ${slug}`
      : await prisma.$queryRaw<PageRow[]>`
          SELECT p.slug, p.title, v.meta_title, v.meta_description, v.blocks
          FROM site_pages p JOIN site_page_versions v ON v.page_id = p.id
          WHERE p.slug = ${slug} AND v.status <> 'RETIRED' ORDER BY v.number DESC LIMIT 1`;
  const row = rows[0];
  const parsed = row ? parseBlocks(row.blocks) : null;
  return row && parsed?.ok ? { slug: row.slug, title: row.title, metaTitle: row.meta_title, metaDescription: row.meta_description, blocks: parsed.blocks } : null;
}

/** The registry claims a page cites, by id or figure key, with their legal state today. */
export async function loadClaims(ids: string[], figureKeys: string[]): Promise<SiteClaim[]> {
  if (ids.length === 0 && figureKeys.length === 0) return [];
  const rows = await prisma.$queryRaw<ClaimRow[]>`
    SELECT id::text AS id, text, category, figure_key, valid_from, valid_to, legal_state, prospectus_label, prospectus_issued_on
    FROM site_live_claims WHERE id::text = ANY(${ids}::text[]) OR figure_key = ANY(${figureKeys}::text[])`;
  return rows.map((r) => ({
    id: r.id,
    text: r.text,
    category: r.category,
    figureKey: r.figure_key,
    validFrom: r.valid_from,
    validTo: r.valid_to,
    legalState: r.legal_state,
    prospectusLabel: r.prospectus_label,
    prospectusIssuedOn: r.prospectus_issued_on,
  }));
}

/** The slugs the sitemap lists, with the WIB day each went live (live) or null (preview lists the six fixed pages). */
export async function loadSitemap(mode: Exclude<SiteMode, 'off'>): Promise<{ slug: string; lastmod: string | null }[]> {
  const rows =
    mode === 'live'
      ? await prisma.$queryRaw<{ slug: string; lastmod: string }[]>`SELECT slug, to_char(timezone('Asia/Jakarta', live_from), 'YYYY-MM-DD') AS lastmod FROM site_live_pages`
      : await prisma.$queryRaw<{ slug: string; lastmod: string | null }[]>`SELECT slug, NULL AS lastmod FROM site_pages`;
  return rows.map((r) => ({ slug: r.slug, lastmod: r.lastmod }));
}
