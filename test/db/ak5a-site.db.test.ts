import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

// AK-5a on real Postgres: the migration puts the Beranda of the design in as a DRAFT in three cases only. The fresh database
// already ran it over the untouched seed (case 1); the tail of the migration is then run again over each other state.
const SQL = readFileSync(join(process.cwd(), 'prisma/migrations/20261205160000_ak5a_site/migration.sql'), 'utf8');
const TAIL = SQL.slice(SQL.indexOf('CREATE TEMP TABLE'))
  .split('\n')
  .filter((l) => !l.startsWith('--'))
  .join('\n')
  .split(';\n')
  .map((x) => x.trim())
  .filter(Boolean);
const SEED = /'(\[\{"type":"PARAGRAPH","text":"Hydromart membantu[^']*)'/.exec(readFileSync(join(process.cwd(), 'prisma/migrations/20261129120000_ai15b_site/migration.sql'), 'utf8'))![1]!;

describeDb('AK-5a: the Beranda draft migration on real Postgres', () => {
  let db: FreshDatabase;
  beforeAll(async () => {
    db = await freshDatabase();
  }, 180_000);
  afterAll(async () => db?.drop());

  const versions = () => db.superuser.$queryRaw<{ number: number; status: string; first: string }[]>`
    SELECT v.number, v.status::text AS status, v.blocks->0->>'type' AS first FROM site_page_versions v JOIN site_pages p ON p.id = v.page_id WHERE p.slug = 'beranda' ORDER BY v.number`;
  const rerun = () => db.superuser.$transaction(async (tx) => { for (const stmt of TAIL) await tx.$executeRawUnsafe(stmt); });
  const setBeranda = (set: string) => db.superuser.$executeRawUnsafe(`UPDATE site_page_versions SET ${set} WHERE page_id = (SELECT id FROM site_pages WHERE slug = 'beranda')`);

  it('replaced the untouched seed draft in place (case 1), and added the depot draft', async () => {
    expect(await versions()).toEqual([{ number: 1, status: 'DRAFT', first: 'HERO' }]);
    const depot = await db.superuser.$queryRaw<{ status: string }[]>`SELECT v.status::text AS status FROM site_page_versions v JOIN site_pages p ON p.id = v.page_id WHERE p.slug = 'depot'`;
    expect(depot).toEqual([{ status: 'DRAFT' }]);
  });

  it('replaces a draft that is equal to the seed again, but never an edited one (case 3: left alone)', async () => {
    await setBeranda(`blocks = '${SEED}'::jsonb, title = 'Judul seed'`);
    expect((await versions())[0]!.first).toBe('PARAGRAPH');
    await rerun();
    expect(await versions()).toEqual([{ number: 1, status: 'DRAFT', first: 'HERO' }]);

    // someone edited it: same blocks as the seed, but last_edited_by is set; or other blocks entirely
    await setBeranda(`blocks = '${SEED}'::jsonb, last_edited_by = '${randomUUID()}'`);
    await rerun();
    expect(await versions()).toEqual([{ number: 1, status: 'DRAFT', first: 'PARAGRAPH' }]);
    await setBeranda(`blocks = '[{"type":"PARAGRAPH","text":"Tulisan staf."}]'::jsonb, last_edited_by = NULL`);
    await rerun();
    expect(await versions()).toEqual([{ number: 1, status: 'DRAFT', first: 'PARAGRAPH' }]);
    const kept = await db.superuser.$queryRaw<{ t: string }[]>`SELECT blocks->0->>'text' AS t FROM site_page_versions v JOIN site_pages p ON p.id = v.page_id WHERE p.slug = 'beranda'`;
    expect(kept).toEqual([{ t: 'Tulisan staf.' }]);
  });

  it('inserts the new draft when the page has no version at all (case 2)', async () => {
    await db.superuser.$executeRawUnsafe(`DELETE FROM site_page_versions WHERE page_id = (SELECT id FROM site_pages WHERE slug = 'beranda')`);
    expect(await versions()).toEqual([]);
    await rerun();
    expect(await versions()).toEqual([{ number: 1, status: 'DRAFT', first: 'HERO' }]);
  });
});
