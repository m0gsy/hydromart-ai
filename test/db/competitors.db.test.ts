import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';

import type { PrismaClient } from '@/generated/prisma/client';
import { addCompetitor, addSighting, leaveRegister } from '@/lib/competitors/service';
import { purgeOld, runWeekly } from '@/lib/competitors/summary';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

// AI-30 PR-2 on real Postgres, as the app's role: the dedupe key, the note and price checks, the
// cascade of sightings, the retention and the weekly row. CI is the proof (no Docker locally).
const WRITER = randomUUID();
const ERASE_ID = randomUUID();
const marketing = { read: true, manage: false, stop: false, role: 'MARKETING' };
const who = { sub: WRITER, role: 'MARKETING' };
const input = { name: 'Depot Air Segar', brand: '', kind: 'DEPOT_ISI_ULANG', kecamatanCode: '317101', kelurahanCode: null, source: 'LAPANGAN', note: '' };

describeDb('AI-30: the competitor watch on real Postgres', () => {
  let db: FreshDatabase;
  let app: PrismaClient;
  beforeAll(async () => {
    db = await freshDatabase();
    app = db.app;
  }, 180_000);
  afterAll(async () => db?.drop());
  beforeEach(async () => {
    await db.superuser.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
      for (const table of ['competitor_sightings', 'competitors', 'competitor_weekly', 'agent_work_logs']) await tx.$executeRawUnsafe(`DELETE FROM ${table}`);
    });
  });

  const row = (over: Record<string, unknown> = {}) => ({ id: randomUUID(), name: 'Depot A', nameKey: 'depot a', kind: 'DEPOT_ISI_ULANG' as const, kecamatanCode: '317101', source: 'LAPANGAN' as const, createdBy: WRITER, ...over });
  const seen = (competitorId: string, over: Record<string, unknown> = {}) => ({ id: randomUUID(), competitorId, seenOn: '2026-11-20', product: 'ISI_ULANG_19L' as const, priceIdr: 6000, enteredBy: WRITER, ...over });

  it('builds the dedupe key from the lower-cased name and refuses the same name in the same kecamatan, not in another', async () => {
    expect(await addCompetitor(app, who, marketing as never, input)).toEqual({ ok: true, done: 'ADDED' });
    expect(await addCompetitor(app, who, marketing as never, { ...input, name: 'DEPOT AIR SEGAR' })).toEqual({ ok: false, error: 'DUPLICATE' });
    expect(await addCompetitor(app, who, marketing as never, { ...input, kecamatanCode: '317102' })).toEqual({ ok: true, done: 'ADDED' });
    // the key is the app's lower-cased name; Postgres lower() may differ for exotic letters, so no CHECK ties them
    await app.competitor.create({ data: row({ name: 'Ä', nameKey: 'ä' }) });
  });

  it('refuses a note with a phone number, an email or a link, however it was written', async () => {
    for (const note of ['wa 0812345678', 'a@b.id', 'lihat HTTPS://x.id']) {
      await expect(app.competitor.create({ data: row({ note }) }), note).rejects.toThrow();
    }
    await expect(app.competitor.create({ data: row({ kecamatanCode: 'Menteng' }) })).rejects.toThrow();
    await expect(app.competitor.create({ data: row({ name: '' , nameKey: '' }) })).rejects.toThrow();
    await app.competitor.create({ data: row({ note: 'buka sampai 21.00' }) });
  });

  it('checks the day, the price range, the link and the note of a sighting', async () => {
    const c = await app.competitor.create({ data: row() });
    await app.competitorSighting.create({ data: seen(c.id) });
    await app.competitorSighting.create({ data: seen(c.id, { priceIdr: null, sourceUrl: 'https://contoh.id/harga' }) });
    for (const bad of [{ seenOn: '2026-02-30' }, { priceIdr: -1 }, { priceIdr: 0 }, { priceIdr: 1_000_001 }, { sourceUrl: 'https://wa.me/6281234567' }, { sourceUrl: 'https://u:p@x.id/' }, { sourceUrl: 'https://x.id/?e=a@b.id' }, { sourceUrl: 'https://t.me/x' }, { sourceUrl: 'http://x.id' }, { note: '081234567890' }]) {
      await expect(app.competitorSighting.create({ data: seen(c.id, bad) }), JSON.stringify(bad)).rejects.toThrow();
    }
    expect(await addSighting(app, who, marketing as never, c.id, { seenOn: '2026-11-20', product: 'GALON_BARU', priceIdr: 45_000, sourceUrl: null, note: '' })).toEqual({ ok: true, done: 'SIGHTED' });
  });

  it('deletes a competitor together with its sightings', async () => {
    const c = await app.competitor.create({ data: row() });
    await app.competitorSighting.create({ data: seen(c.id) });
    await app.competitor.delete({ where: { id: c.id } });
    expect(await app.competitorSighting.count()).toBe(0);
  });

  it('erases a competitor with its sightings through the manager action, leaving only a coded log line', async () => {
    await app.competitor.create({ data: row({ id: ERASE_ID, name: 'Hapus Aku', nameKey: 'hapus aku' }) });
    await app.competitorSighting.create({ data: seen(ERASE_ID) });
    expect(await leaveRegister(app, { read: true, manage: true, stop: true, role: 'DIREKTUR' }, 'erase', ERASE_ID, 'PERMINTAAN_PEMILIK')).toEqual({ ok: true, done: 'ERASED' });
    expect(await app.competitor.count({ where: { id: ERASE_ID } })).toBe(0);
    expect(await app.competitorSighting.count()).toBe(0);
    expect((await app.agentWorkLog.findMany({ where: { kind: 'COMPETITOR_ERASED' } })).map((l) => l.summary)).toEqual([`competitor=${ERASE_ID} reason=PERMINTAAN_PEMILIK`]);
  });

  it('purges sightings older than 24 months and inactive competitors never sighted, and nothing else', async () => {
    const old = await app.competitor.create({ data: row({ name: 'Lama', nameKey: 'lama', active: false, createdAt: new Date('2024-01-01T00:00:00Z') }) });
    const active = await app.competitor.create({ data: row({ name: 'Aktif', nameKey: 'aktif', createdAt: new Date('2024-01-01T00:00:00Z') }) });
    const fresh = await app.competitor.create({ data: row({ name: 'Baru', nameKey: 'baru', active: false }) });
    await app.competitorSighting.create({ data: seen(active.id, { seenOn: '2024-06-01' }) });
    await app.competitorSighting.create({ data: seen(active.id, { seenOn: '2026-11-01' }) });
    expect(await purgeOld(app, '2026-11-23')).toEqual({ sightings: 1, competitors: 1 });
    expect((await app.competitor.findMany({ orderBy: { name: 'asc' } })).map((c) => c.id).sort()).toEqual([active.id, fresh.id].sort());
    expect(old.id).not.toBe(active.id);
    expect(await app.competitorSighting.count()).toBe(1);
  });

  it('writes one weekly row, with the Riset Pasar agent built, and a rerun adds nothing', async () => {
    expect((await app.agent.findUnique({ where: { id: 'riset-pasar' } }))?.build).toBe('BUILT');
    const now = new Date('2026-11-22T23:30:00Z');
    const first = await runWeekly(app, '2026-11-23', { now, llm: null });
    expect(first).toMatchObject({ weekStart: '2026-11-23', new: 0, sightings: 0, kecUp: 0, llm: 0 });
    expect(await runWeekly(app, '2026-11-23', { now, llm: null })).toMatchObject({ weekStart: '2026-11-23' });
    expect(await app.competitorWeekly.count()).toBe(1);
    expect(await app.agentWorkLog.count({ where: { agentId: 'riset-pasar', kind: 'COMPETITOR_WEEKLY' } })).toBe(1);
    await expect(app.competitorWeekly.create({ data: { weekStart: 'nope', summary: {} } })).rejects.toThrow();
  });
});
