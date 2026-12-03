import { describe, expect, it, vi } from 'vitest';

import { addNote, deleteNote, hasPersonalData, visibleNotes } from './notes';

const who = { sub: 'person-1', role: 'HEAD_OFFICE' };
const ID = '00000000-0000-4000-8000-000000000001';
const D1 = '00000000-0000-4000-8000-0000000000d1';
const D2 = '00000000-0000-4000-8000-0000000000d2';
const SCOPE = new Set([D1]);

function fakeDb() {
  const calls = { created: [] as unknown[], deleted: [] as unknown[], logs: [] as { kind: string; summary: string }[] };
  const tx = {
    chartNote: {
      create: vi.fn(async ({ data }: { data: unknown }) => {
        calls.created.push(data);
        return { id: ID };
      }),
      deleteMany: vi.fn(async (args: unknown) => {
        calls.deleted.push(args);
        return { count: 1 };
      }),
    },
    agentWorkLog: { create: vi.fn(async ({ data }: { data: { kind: string; summary: string } }) => void calls.logs.push(data)) },
  };
  return { calls, db: { $transaction: async (f: (t: typeof tx) => unknown) => f(tx) } as never };
}

describe('hasPersonalData', () => {
  it.each(['Hubungi 0812-3456-7890', 'wa 081234567890', 'budi@contoh.id', 'lihat https://x.id', 'Dibuka Bpk. Budi', 'Ibu Siti datang', 'pak budi hadir', 'ibu siti datang', 'Bu Siti hadir'])('refuses %s', (t) => expect(hasPersonalData(t)).toBe(true));
  it.each(['Acara bazar, Summarecon', 'Promo 11.11', 'Gangguan listrik, 3 depot', 'bu lurah hadir', 'pak camat hadir', 'pak rt hadir', 'bu rw hadir', 'pak kades hadir', 'pak bupati hadir', 'pak wali kota hadir', 'pak gubernur hadir'])('allows %s', (t) => expect(hasPersonalData(t)).toBe(false));
});

describe('addNote', () => {
  const ok = { date: '2026-11-17', depotId: null, kind: 'ACARA', text: 'Acara bazar, Summarecon' };
  it('writes the note and one log line with ids only', async () => {
    const { db, calls } = fakeDb();
    expect(await addNote(db, who, ok, SCOPE)).toEqual({ ok: true, done: 'NOTE_ADDED' });
    expect(calls.created).toEqual([{ date: '2026-11-17', depotId: null, kind: 'ACARA', text: 'Acara bazar, Summarecon', createdBy: 'person-1' }]);
    expect(calls.logs).toEqual([expect.objectContaining({ kind: 'CHART_NOTE_ADDED', summary: `by=HEAD_OFFICE note=${ID} kind=ACARA date=2026-11-17` })]);
  });
  it.each([
    [{ ...ok, date: '2026-02-30' }, 'BAD_DATE'],
    [{ ...ok, date: '17 Nov' }, 'BAD_DATE'],
    [{ ...ok, kind: 'LAIN' }, 'BAD_KIND'],
    [{ ...ok, depotId: 'x' }, 'BAD_DEPOT'],
    [{ ...ok, text: '   ' }, 'BAD_TEXT'],
    [{ ...ok, text: 'a'.repeat(141) }, 'BAD_TEXT'],
    [{ ...ok, text: 'Acara \u2014 besar' }, 'BAD_TEXT'],
    [{ ...ok, text: 'Telepon 081234567890' }, 'PERSONAL'],
  ])('refuses %j with %s and writes nothing', async (input, error) => {
    const { db, calls } = fakeDb();
    expect(await addNote(db, who, input, SCOPE)).toEqual({ ok: false, error });
    expect(calls.created).toEqual([]);
    expect(calls.logs).toEqual([]);
  });
  it('refuses a depot outside the writer scope, and accepts one inside it', async () => {
    const { db, calls } = fakeDb();
    expect(await addNote(db, who, { ...ok, depotId: D2 }, SCOPE)).toEqual({ ok: false, error: 'OUT_OF_SCOPE' });
    expect(calls.created).toEqual([]);
    expect((await addNote(db, who, { ...ok, depotId: D1 }, SCOPE)).ok).toBe(true);
  });
  it('takes exactly 140 characters', async () => {
    expect((await addNote(fakeDb().db, who, { ...ok, text: 'a'.repeat(140) }, SCOPE)).ok).toBe(true);
  });
});

describe('deleteNote', () => {
  it('deletes only the note of the person, and logs it', async () => {
    const { db, calls } = fakeDb();
    expect(await deleteNote(db, who, ID)).toEqual({ ok: true, done: 'NOTE_DELETED' });
    expect(calls.deleted).toEqual([{ where: { id: ID, createdBy: 'person-1' } }]);
    expect(calls.logs[0]?.kind).toBe('CHART_NOTE_DELETED');
  });
  it('refuses an id that is not one', async () => {
    expect(await deleteNote(fakeDb().db, who, 'x')).toEqual({ ok: false, error: 'NOT_FOUND' });
  });
});

describe('visibleNotes', () => {
  it('shows a depot-scoped reader the network notes and the notes of their own depots only', () => {
    const notes = [{ id: 'n', depotId: null }, { id: 'a', depotId: D1 }, { id: 'b', depotId: D2 }];
    expect(visibleNotes(notes, SCOPE).map((n) => n.id)).toEqual(['n', 'a']);
    expect(visibleNotes(notes, new Set()).map((n) => n.id)).toEqual(['n']);
  });
});
