import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { blockRefs, hasPlaceholder, parseBlocks, typedTexts, wordsProblem } from './blocks';
import { PAGES } from './pages';

// The six pages the migration seeds, read from the SQL itself: the skeleton must be valid blocks, hold no digit
// and no forbidden wording (every number reaches a page through a CLAIM or FIGURE block).
const SQL = readFileSync(join(process.cwd(), 'prisma/migrations/20261129120000_ai15b_site/migration.sql'), 'utf8');
const rows = [...SQL.matchAll(/\('(\w+)', '([^']+)', '([^']+)',\n\s+'([^']+)',\n\s+'(\[.*\])'\)/g)].map((m) => ({ slug: m[1]!, title: m[2]!, metaTitle: m[3]!, metaDescription: m[4]!, blocks: JSON.parse(m[5]!) as unknown }));

describe('the seeded pages', () => {
  it('are the six first fixed pages, each with valid blocks', () => {
    expect(rows.map((r) => r.slug)).toEqual(PAGES.slice(0, 6).map((p) => p.slug));
    for (const r of rows) {
      const parsed = parseBlocks(r.blocks);
      expect(parsed.ok, r.slug).toBe(true);
    }
  });

  it('hold no number and no forbidden wording in any typed word, title or meta', () => {
    for (const r of rows) {
      const parsed = parseBlocks(r.blocks);
      const words = [...(parsed.ok ? typedTexts(parsed.blocks) : []), r.title, r.metaTitle, r.metaDescription];
      expect(words.filter((w) => /\p{N}/u.test(w)), r.slug).toEqual([]);
      expect(wordsProblem(words, []), r.slug).toBeNull();
      expect(r.metaTitle.length).toBeLessThanOrEqual(60);
      expect(r.metaDescription.length).toBeLessThanOrEqual(160);
    }
  });

  it('show their figures only by key', () => {
    const peluang = rows.find((r) => r.slug === 'peluang');
    const parsed = parseBlocks(peluang?.blocks);
    expect(parsed.ok && blockRefs(parsed.blocks).figureKeys.length).toBeGreaterThan(0);
  });
});

// AK-5a: the migration that adds the depot page and the new DRAFT of the Beranda. Drafts only: nothing here goes live by itself.
const AK = readFileSync(join(process.cwd(), 'prisma/migrations/20261205160000_ak5a_site/migration.sql'), 'utf8');
const akRows = [...AK.matchAll(/\('(\w+)', (?:\(SELECT[^\n]*\)|\d+),?\s*'([^']+)', '([^']+)',\s+'([^']+)',\s+'(\[.*\])'\)/g)].map((m) => ({ slug: m[1]!, title: m[2]!, metaTitle: m[3]!, metaDescription: m[4]!, blocks: JSON.parse(m[5]!) as unknown }));

describe('the AK-5a drafts', () => {
  it('are a Beranda and a depot page, each with valid blocks, no digit, no placeholder and no forbidden wording', () => {
    expect(akRows.map((r) => r.slug)).toEqual(['beranda', 'depot']);
    expect(PAGES.map((p) => p.slug)).toContain('depot');
    for (const r of akRows) {
      const parsed = parseBlocks(r.blocks);
      expect(parsed.ok, r.slug).toBe(true);
      const words = [...(parsed.ok ? typedTexts(parsed.blocks) : []), r.title, r.metaTitle, r.metaDescription];
      expect(words.filter((w) => /\p{N}/u.test(w) || hasPlaceholder(w)), r.slug).toEqual([]);
      expect(wordsProblem(words, []), r.slug).toBeNull();
      expect(r.metaTitle.length).toBeLessThanOrEqual(60);
      expect(r.metaDescription.length).toBeLessThanOrEqual(160);
    }
  });

  it('give the Beranda the anchors the header links to, and the depot page a claim slot that cannot publish yet', () => {
    const beranda = parseBlocks(akRows[0]!.blocks);
    const ids = beranda.ok ? beranda.blocks.flatMap((b) => (b.type === 'HEADING' && b.id ? [b.id] : [])) : [];
    expect(ids).toEqual(['cara-kerja', 'paket', 'prospektus', 'siapa', 'faq', 'kontak']);
    expect(beranda.ok && beranda.blocks[0]!.type).toBe('HERO');
    expect(beranda.ok && blockRefs(beranda.blocks).figureKeys.length).toBeGreaterThan(0);
    const table = beranda.ok ? beranda.blocks.find((b) => b.type === 'TABLE') : undefined;
    expect(table && table.type === 'TABLE' && table.columns).toEqual(['Paket', 'Biaya waralaba', 'Perkiraan biaya pembangunan', 'Ukuran lokasi minimum']);
    expect(beranda.ok && blockRefs(beranda.blocks).figureKeys).toEqual(['paket.owner.biaya_waralaba', 'paket.owner.biaya_bangun', 'paket.owner.luas_minimum']);
    expect(JSON.stringify(akRows[0]!.blocks)).not.toMatch(/impas/i);
    const depot = parseBlocks(akRows[1]!.blocks);
    expect(depot.ok && blockRefs(depot.blocks).claimIds).toEqual(['00000000-0000-4000-8000-000000000000']);
  });

  it('inserts through the draft-only trigger and never sets a status', () => {
    const cols = /INSERT INTO "site_page_versions" \(([^)]*)\)/.exec(AK)![1]!;
    expect(cols).not.toMatch(/status|live_from|decided/);
  });
});

// The 30 Nov entity corrections of "Tentang Kelola" and "Tentang Indowater": the new text must pass what submitVersion checks (wording, no stray number, meta length).
describe.each(['20261214100000_site_kelola_operator', '20261214100100_site_tentang_franchisor'])('the entity correction %s', (name) => {
  it('is valid blocks with no digit, no placeholder and no forbidden wording', () => {
    const sql = readFileSync(join(process.cwd(), 'prisma/migrations', name, 'migration.sql'), 'utf8');
    const blocks = JSON.parse(/"blocks" = '(\[.*\])'::jsonb,/.exec(sql)![1]!) as unknown;
    const meta = /"meta_description" = '([^']+)'/.exec(sql)![1]!;
    const parsed = parseBlocks(blocks);
    expect(parsed.ok).toBe(true);
    const words = [...(parsed.ok ? typedTexts(parsed.blocks) : []), meta];
    expect(words.filter((w) => /\p{N}/u.test(w) || hasPlaceholder(w))).toEqual([]);
    expect(wordsProblem(words, [])).toBeNull();
    expect(meta.length).toBeLessThanOrEqual(160);
    expect(parsed.ok && blockRefs(parsed.blocks)).toMatchObject({ claimIds: [], figureKeys: [] });
  });
});

// The site role has no session and no staff data: the site code imports only the database client, the pure
// content and claim rules, and its own files (plus Next's own and Node's).
describe('isolation of the site code', () => {
  // S3 adds the form's pure pieces: the consent wording, the option labels (plain tables), the body reader and the per-address counters.
  const ALLOWED = ['@/lib/db', '@/lib/content/rules', '@/lib/claims/rules', '@/lib/read/format', '@/site/respond', '@/site/hit', '@/lib/leads/consent-text', '@/lib/crm/labels', '@/lib/http-body', '@/lib/leads/limits', '@/styles/hydromart-tokens.json'];
  const files = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true, recursive: true })
      .filter((e) => e.isFile() && /\.(ts|tsx)$/.test(e.name) && !/\.test\./.test(e.name))
      .map((e) => join(e.parentPath, e.name));

  it('imports nothing outside the allowed modules', () => {
    const seen: string[] = [];
    for (const f of [...files('src/site'), ...files('src/app/situs')]) {
      for (const m of readFileSync(f, 'utf8').matchAll(/from '([^']+)'/g)) {
        const spec = m[1]!;
        if (spec.startsWith('.') || spec.startsWith('node:') || ALLOWED.includes(spec)) continue;
        seen.push(`${f}: ${spec}`);
      }
    }
    expect(seen).toEqual([]);
  });
});
