import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

// The entity correction of "Tentang Kelola" on real Postgres: the fresh database already ran it over the untouched seed (case 1);
// the statement is then run again over the seed text and over an edited draft.
const SQL = readFileSync(join(process.cwd(), 'prisma/migrations/20261214100000_site_kelola_operator/migration.sql'), 'utf8');
const STMT = SQL.split('\n').filter((l) => !l.startsWith('--')).join('\n').trim();
const SEED = /'(\[\{"type":"PARAGRAPH","text":"PT Hydromart Kelola Profesional, disebut Kelola, adalah[^']*)'/.exec(readFileSync(join(process.cwd(), 'prisma/migrations/20261129120000_ai15b_site/migration.sql'), 'utf8'))![1]!;

describeDb('Tentang Kelola: the operator text migration on real Postgres', () => {
  let db: FreshDatabase;
  beforeAll(async () => {
    db = await freshDatabase();
  }, 180_000);
  afterAll(async () => db?.drop());

  const first = async () => (await db.superuser.$queryRaw<{ t: string }[]>`SELECT v.blocks->0->>'text' AS t FROM site_page_versions v JOIN site_pages p ON p.id = v.page_id WHERE p.slug = 'kelola'`)[0]!.t;
  const setKelola = (set: string) => db.superuser.$executeRawUnsafe(`UPDATE site_page_versions SET ${set} WHERE page_id = (SELECT id FROM site_pages WHERE slug = 'kelola')`);

  it('replaced the untouched seed draft in place', async () => {
    expect(await first()).toBe('PT Hydromart Kelola Profesional (Kelola) adalah perusahaan yang mengelola depot HYDROMART. Waralaba Hydromart ditawarkan oleh PT Indowater Air Minum. Hubungi kami untuk rekrutmen; untuk kemitraan waralaba, isi formulir Konsultasi.');
  });

  it('leaves an edited draft alone, and replaces a draft equal to the seed again', async () => {
    await setKelola(`blocks = '${SEED}'::jsonb, last_edited_by = '${randomUUID()}'`);
    await db.superuser.$executeRawUnsafe(STMT);
    expect(await first()).toMatch(/adalah bagian dari Hydromart/);
    await setKelola(`last_edited_by = NULL`);
    await db.superuser.$executeRawUnsafe(STMT);
    expect(await first()).toMatch(/mengelola depot/);
  });
});
