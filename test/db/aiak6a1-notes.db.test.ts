import { afterAll, beforeAll, expect, it } from 'vitest';

import { addNote, deleteNote, listNotes, notesBetween } from '@/lib/ringkasan/notes';

import { describeDb, freshDatabase, type FreshDatabase } from './fresh-db';

const DEPOT = '00000000-0000-4000-8000-0000000000d1';
const ME = { sub: 'person-1', role: 'HEAD_OFFICE' };
const OTHER = { sub: 'person-2', role: 'DIREKTUR' };
const SCOPE = new Set([DEPOT]);
let db: FreshDatabase;

describeDb('the chart notes on Postgres (AI-AK6a1)', () => {
  beforeAll(async () => {
    db = await freshDatabase();
  }, 180_000);
  afterAll(async () => db?.drop());

  it('adds, lists newest first by day, filters by month, and logs each write', async () => {
    expect(await addNote(db.app, ME, { date: '2026-11-11', depotId: null, kind: 'PROMO', text: 'Promo 11.11' }, SCOPE)).toEqual({ ok: true, done: 'NOTE_ADDED' });
    expect(await addNote(db.app, ME, { date: '2026-11-17', depotId: DEPOT, kind: 'ACARA', text: 'Acara bazar, Summarecon' }, SCOPE)).toEqual({ ok: true, done: 'NOTE_ADDED' });
    expect(await addNote(db.app, OTHER, { date: '2026-10-30', depotId: null, kind: 'GANGGUAN', text: 'Gangguan listrik, 3 depot' }, SCOPE)).toEqual({ ok: true, done: 'NOTE_ADDED' });
    expect((await listNotes(db.app)).map((n) => n.date)).toEqual(['2026-11-17', '2026-11-11', '2026-10-30']);
    expect((await listNotes(db.app, { month: '2026-11' })).map((n) => n.kind)).toEqual(['ACARA', 'PROMO']);
    expect((await notesBetween(db.app, '2026-11-01', '2026-11-30')).map((n) => n.date)).toEqual(['2026-11-11', '2026-11-17']);
    const logs = await db.app.agentWorkLog.findMany({ where: { agentId: 'ringkasan', kind: 'CHART_NOTE_ADDED' } });
    expect(logs).toHaveLength(3);
    expect(logs.every((l) => /^by=[A-Z_]+ note=[0-9a-f-]{36} kind=[A-Z]+ date=\d{4}-\d{2}-\d{2}$/.test(l.summary))).toBe(true);
  });

  it('lets a person delete only their own note, and logs it', async () => {
    const mine = (await listNotes(db.app, { month: '2026-11' }))[0];
    expect(await deleteNote(db.app, OTHER, mine?.id as string)).toEqual({ ok: false, error: 'NOT_FOUND' });
    expect((await listNotes(db.app, { month: '2026-11' })).some((n) => n.id === mine?.id)).toBe(true);
    expect(await db.app.chartNote.deleteMany({ where: { id: mine?.id as string, createdBy: OTHER.sub } })).toEqual({ count: 0 });
    expect(await deleteNote(db.app, ME, mine?.id as string)).toEqual({ ok: true, done: 'NOTE_DELETED' });
    expect(await listNotes(db.app, { month: '2026-11' })).toHaveLength(1);
    expect(await db.app.agentWorkLog.count({ where: { kind: 'CHART_NOTE_DELETED' } })).toBe(1);
  });

  it('holds the shape in the database too: a bad day or a text over 140 characters is refused', async () => {
    const bad = (date: string, text: string) => db.app.chartNote.create({ data: { date, kind: 'LAINNYA', text, createdBy: 'p' } });
    await expect(bad('17 Nov', 'x')).rejects.toThrow();
    await expect(bad('2026-11-17', '')).rejects.toThrow();
    await expect(bad('2026-11-17', 'a'.repeat(141))).rejects.toThrow();
    await expect(bad('2026-11-17', 'a'.repeat(140))).resolves.toBeTruthy();
  });
});
