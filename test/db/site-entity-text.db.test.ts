import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

// The 30 Nov 2026 entity corrections of "Tentang Kelola" and "Tentang Indowater" on real Postgres: the fresh database already ran
// them over the untouched seeds (case 1); each statement is then run again over its seed text and over an edited draft.
const read = (name: string) => readFileSync(join(process.cwd(), 'prisma/migrations', name, 'migration.sql'), 'utf8');
const stmt = (name: string) => read(name).split('\n').filter((l) => !l.startsWith('--')).join('\n').trim();
const SEED = read('20261129120000_ai15b_site');
const PAGES = [
  {
    slug: 'kelola',
    stmt: stmt('20261214100000_site_kelola_operator'),
    seed: /'(\[\{"type":"PARAGRAPH","text":"PT Hydromart Kelola Profesional, disebut Kelola, adalah[^']*)'/.exec(SEED)![1]!,
    now: 'PT Hydromart Kelola Profesional (Kelola) adalah perusahaan yang mengelola depot HYDROMART. Waralaba Hydromart ditawarkan oleh PT Indowater Air Minum. Hubungi kami untuk rekrutmen; untuk kemitraan waralaba, isi formulir Konsultasi.',
    old: /adalah bagian dari Hydromart/,
  },
  {
    slug: 'tentang',
    stmt: stmt('20261214100100_site_tentang_franchisor'),
    seed: /'(\[\{"type":"PARAGRAPH","text":"Indowater adalah perusahaan di balik merek Hydromart[^']*)'/.exec(SEED)![1]!,
    now: 'PT Indowater Air Minum adalah pemilik merek dan pemberi waralaba Hydromart, serta pengelola data calon mitra.',
    old: /^Indowater adalah perusahaan di balik merek Hydromart\.$/,
  },
];

describeDb('Tentang Kelola and Tentang Indowater: the entity text migrations on real Postgres', () => {
  let db: FreshDatabase;
  beforeAll(async () => {
    db = await freshDatabase();
  }, 180_000);
  afterAll(async () => db?.drop());

  const first = async (slug: string) =>
    (await db.superuser.$queryRaw<{ t: string }[]>`SELECT v.blocks->0->>'text' AS t FROM site_page_versions v JOIN site_pages p ON p.id = v.page_id WHERE p.slug = ${slug}`)[0]!.t;
  const setPage = (slug: string, set: string) => db.superuser.$executeRawUnsafe(`UPDATE site_page_versions SET ${set} WHERE page_id = (SELECT id FROM site_pages WHERE slug = '${slug}')`);

  it.each(PAGES)('replaced the untouched $slug seed draft in place', async ({ slug, now }) => {
    expect(await first(slug)).toBe(now);
  });

  it.each(PAGES)('leaves an edited $slug draft alone, and replaces a draft equal to the seed again', async ({ slug, stmt: sql, seed, now, old }) => {
    await setPage(slug, `blocks = '${seed}'::jsonb, last_edited_by = '${randomUUID()}'`);
    await db.superuser.$executeRawUnsafe(sql);
    expect(await first(slug)).toMatch(old);
    await setPage(slug, `last_edited_by = NULL`);
    await db.superuser.$executeRawUnsafe(sql);
    expect(await first(slug)).toBe(now);
  });
});
