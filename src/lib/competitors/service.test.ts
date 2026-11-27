import { describe, expect, it, vi } from 'vitest';

import { addCompetitor, addSighting, deleteSighting } from './service';

const ME = '11111111-1111-4111-8111-111111111111';
const CID = '33333333-3333-4333-8333-333333333333';
const who = { sub: ME, role: 'MARKETING' } as never;
const marketing = { read: true, manage: false, stop: false, role: 'MARKETING' } as never;
const finance = { read: true, manage: false, stop: false, role: 'FINANCE' } as never;
const direksi = { read: true, manage: true, stop: true, role: 'DIREKTUR' } as never;
const input = { name: 'Depot Air Segar', brand: '', kind: 'DEPOT_ISI_ULANG', kecamatanCode: '317101', kelurahanCode: null, source: 'LAPANGAN', note: '' };
const seen = { seenOn: '2026-11-20', product: 'ISI_ULANG_19L', priceIdr: 6000, sourceUrl: null, note: '' };

function fakeDb(existing: unknown = null, createError?: unknown) {
  const db = {
    competitor: {
      findUnique: vi.fn(async () => existing),
      create: vi.fn<(a: { data: Record<string, unknown> }) => Promise<unknown>>(async () => {
        if (createError) throw createError;
        return {};
      }),
    },
    competitorSighting: { create: vi.fn<(a: { data: Record<string, unknown> }) => Promise<unknown>>(async () => ({})), deleteMany: vi.fn(async () => ({ count: 1 })) },
  };
  return { db: db as never, raw: db };
}

describe('adding a competitor', () => {
  it('saves it under the lower-cased name key, written by the signed-in person', async () => {
    const { db, raw } = fakeDb();
    expect(await addCompetitor(db, who, marketing, input)).toEqual({ ok: true, done: 'ADDED' });
    expect(raw.competitor.create.mock.calls[0]![0].data).toMatchObject({ name: 'Depot Air Segar', nameKey: 'depot air segar', createdBy: ME });
  });
  it('says "Sudah ada di register" for the same name in the same kecamatan, also when two save at once', async () => {
    expect(await addCompetitor(fakeDb({ id: CID }).db, who, marketing, { ...input, name: 'DEPOT AIR SEGAR' })).toEqual({ ok: false, error: 'DUPLICATE' });
    expect(await addCompetitor(fakeDb(null, { code: 'P2002' }).db, who, marketing, input)).toEqual({ ok: false, error: 'DUPLICATE' });
  });
  it('refuses a read-only role and a note holding a phone number, saving nothing', async () => {
    const { db, raw } = fakeDb();
    expect(await addCompetitor(db, who, finance, input)).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await addCompetitor(db, who, marketing, { ...input, note: 'wa 081234567890' })).toEqual({ ok: false, error: 'BAD_NOTE' });
    expect(raw.competitor.create).not.toHaveBeenCalled();
  });
  it('does not hide an unexpected database error', async () => {
    await expect(addCompetitor(fakeDb(null, new Error('down')).db, who, marketing, input)).rejects.toThrow('down');
  });
});

describe('a sighting', () => {
  it('is saved for a known competitor, and refused for an unknown one, a bad price or a read-only role', async () => {
    const known = fakeDb({ id: CID });
    expect(await addSighting(known.db, who, marketing, CID, seen, new Date('2026-11-28T03:00:00Z'))).toEqual({ ok: true, done: 'SIGHTED' });
    expect(known.raw.competitorSighting.create.mock.calls[0]![0].data).toMatchObject({ competitorId: CID, enteredBy: ME, priceIdr: 6000 });
    expect(await addSighting(fakeDb().db, who, marketing, CID, seen)).toEqual({ ok: false, error: 'NO_COMPETITOR' });
    expect(await addSighting(known.db, who, marketing, 'nope', seen)).toEqual({ ok: false, error: 'NO_COMPETITOR' });
    expect(await addSighting(known.db, who, marketing, CID, { ...seen, priceIdr: 2_000_000 })).toEqual({ ok: false, error: 'BAD_PRICE' });
    expect(await addSighting(known.db, who, finance, CID, seen)).toEqual({ ok: false, error: 'NOT_ALLOWED' });
  });
  it('is deleted by a manager only', async () => {
    const { db, raw } = fakeDb();
    expect(await deleteSighting(db, marketing, CID)).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await deleteSighting(db, direksi, 'x')).toEqual({ ok: false, error: 'NO_SIGHTING' });
    expect(await deleteSighting(db, direksi, CID)).toEqual({ ok: true, done: 'DELETED' });
    raw.competitorSighting.deleteMany.mockResolvedValueOnce({ count: 0 });
    expect(await deleteSighting(db, direksi, CID)).toEqual({ ok: false, error: 'NO_SIGHTING' });
  });
});
