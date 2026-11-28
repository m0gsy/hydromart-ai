import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { blockRefs, parseBlocks, typedTexts, wordsProblem } from './blocks';
import { PAGES } from './pages';

// The six pages the migration seeds, read from the SQL itself: the skeleton must be valid blocks, hold no digit
// and no forbidden wording (every number reaches a page through a CLAIM or FIGURE block).
const SQL = readFileSync(join(process.cwd(), 'prisma/migrations/20261129120000_ai15b_site/migration.sql'), 'utf8');
const rows = [...SQL.matchAll(/\('(\w+)', '([^']+)', '([^']+)',\n\s+'([^']+)',\n\s+'(\[.*\])'\)/g)].map((m) => ({ slug: m[1]!, title: m[2]!, metaTitle: m[3]!, metaDescription: m[4]!, blocks: JSON.parse(m[5]!) as unknown }));

describe('the seeded pages', () => {
  it('are the six fixed pages, each with valid blocks', () => {
    expect(rows.map((r) => r.slug)).toEqual(PAGES.map((p) => p.slug));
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

// The site role has no session and no staff data: the site code imports only the database client, the pure
// content and claim rules, and its own files (plus Next's own and Node's).
describe('isolation of the site code', () => {
  // S3 adds the form's pure pieces: the consent wording, the option labels (plain tables), the body reader and the per-address counters.
  const ALLOWED = ['@/lib/db', '@/lib/content/rules', '@/lib/claims/rules', '@/lib/read/format', '@/site/respond', '@/site/hit', '@/lib/leads/consent-text', '@/lib/crm/labels', '@/lib/http-body', '@/lib/leads/limits'];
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
