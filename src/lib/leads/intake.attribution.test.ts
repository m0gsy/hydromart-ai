import { afterEach, describe, expect, it, vi } from 'vitest';

const { createProspect, recordAttribution } = vi.hoisted(() => ({ createProspect: vi.fn(), recordAttribution: vi.fn() }));
vi.mock('@/lib/crm/service', () => ({ createProspect }));
vi.mock('@/lib/attribution/record', () => ({ recordAttribution }));

import { createIntake, formVia } from './intake';

const ENTITY = '33333333-4444-4555-8666-777777777777';
const input = { fullName: 'Budi Santoso', phone: '+6281234567890', city: 'Bekasi', province: 'Jawa Barat', capitalRange: 'UNKNOWN', locationOwnership: 'UNKNOWN', startPlan: 'UNDECIDED', src: 'meta-nov' } as never;
const db = { hdEvent: { createMany: vi.fn(async () => ({ count: 1 })) } } as never;
const attribution = { channel: 'FORM' as const, srcCode: 'meta-nov', ref: 'ab2cde' };

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe('createIntake and attribution', () => {
  it('hands createProspect nothing extra while ATTRIBUTION_ENABLED is blank, whatever the door sends', async () => {
    createProspect.mockResolvedValue({ ok: true, prospectId: 'p1' });
    await createIntake(db, ENTITY, input, new Date(), formVia('meta-nov', attribution));
    expect(createProspect.mock.calls[0]![1]).not.toHaveProperty('inTx');
    expect(createProspect.mock.calls[0]![1]).toMatchObject({ createNote: 'formulir publik; kode: meta-nov' });
  });
  it('records the source inside the creation transaction when it is on, and the note stays the same', async () => {
    vi.stubEnv('ATTRIBUTION_ENABLED', 'true');
    createProspect.mockResolvedValue({ ok: true, prospectId: 'p1' });
    await createIntake(db, ENTITY, input, new Date(), formVia('meta-nov', attribution));
    const given = createProspect.mock.calls[0]![1] as { inTx: (tx: unknown, id: string) => Promise<void>; createNote: string };
    expect(given.createNote).toBe('formulir publik; kode: meta-nov');
    const tx = {};
    await given.inTx(tx, 'p1');
    expect(recordAttribution).toHaveBeenCalledWith(tx, ENTITY, 'p1', attribution);
  });
  it('a repeat phone writes no attribution: the first touch stays', async () => {
    vi.stubEnv('ATTRIBUTION_ENABLED', 'true');
    createProspect.mockResolvedValue({ ok: false, duplicateOf: 'p0' });
    const dbRepeat = { $transaction: async (work: (t: unknown) => unknown) => work({ $executeRaw: vi.fn(), prospectHistory: { count: async () => 1, create: vi.fn() } }) } as never;
    expect(await createIntake(dbRepeat, ENTITY, input, new Date(), formVia('meta-nov', attribution))).toEqual({ status: 'repeat', prospectId: 'p0' });
    expect(recordAttribution).not.toHaveBeenCalled();
  });
  it('a door that sends no attribution (staff-made, import) is untouched even when on', async () => {
    vi.stubEnv('ATTRIBUTION_ENABLED', 'true');
    createProspect.mockResolvedValue({ ok: true, prospectId: 'p1' });
    await createIntake(db, ENTITY, input, new Date(), formVia('meta-nov'));
    expect(createProspect.mock.calls[0]![1]).not.toHaveProperty('inTx');
  });
});
