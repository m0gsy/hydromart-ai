import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@/generated/prisma/client';

const createProspect = vi.hoisted(() => vi.fn());
vi.mock('./service', () => ({ createProspect }));

import { classifyLegacy, IMPORT_CAP, importLegacy, importNote, previewLegacy, type LegacyApp } from './legacy';

const ENTITY = '3f1e2d4c-8b7a-4f60-9e21-5c4b3a291807';
const ME = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2026-12-30T05:00:00Z');
const id = (n: number) => `${String(n).padStart(8, '0')}-aaaa-4bbb-8ccc-dddddddddddd`;
const app = (n: number, over: Partial<LegacyApp> = {}): LegacyApp => ({
  id: id(n),
  stage: 'PENDING',
  applicantName: `Pelamar ${n}`,
  applicantPhoneE164: `+6281${String(n).padStart(9, '0')}`,
  city: 'Bogor',
  province: 'Jawa Barat',
  proposedName: null,
  investmentAmountIdr: 300_000_000,
  firstSource: null,
  privacyConsentVersion: '2026-11-23',
  submittedAt: '2026-11-01T03:00:00.000Z',
  ...over,
});

/** A database that only answers what `known` asks: which ids are imported, which phones are held. */
function fakeCtx(state: { imported: string[]; phones: string[] }) {
  const tx = {
    $executeRaw: async () => 0,
    prospect: { findMany: vi.fn(async () => state.imported.map((legacyApplicationId) => ({ legacyApplicationId }))) },
    prospectPhone: { findMany: vi.fn(async () => state.phones.map((e164) => ({ e164 }))) },
  };
  const db = { $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx) } as unknown as PrismaClient;
  return { db, legalEntityIds: [ENTITY], actor: ME, now: NOW };
}

beforeEach(() => {
  createProspect.mockReset();
  createProspect.mockResolvedValue({ ok: true, prospectId: id(999) });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('classifyLegacy', () => {
  it('sorts every application into exactly one bucket, by the import\'s own rules', () => {
    const apps = [
      app(1), // importable
      app(2), // already imported
      app(3, { applicantPhoneE164: null }), // no phone
      app(4, { applicantPhoneE164: '+6521234567' }), // not an Indonesian mobile number
      app(5, { applicantName: 'x' }), // a name the CRM refuses
      app(6, { city: ' ' }), // no city
      app(7, { applicantPhoneE164: app(8).applicantPhoneE164 }), // the phone of the next one: this is first, so importable
      app(8), // same phone as 7 within the list: a duplicate
      app(9), // held by the CRM
    ];
    const { buckets, importable } = classifyLegacy(apps, new Set([id(2)]), new Set([app(9).applicantPhoneE164 as string]), NOW);
    expect(buckets).toEqual({ alreadyImported: 1, noPhone: 2, invalid: 2, expiredNoConsent: 0, duplicatePhone: 2, importable: 2 });
    expect(importable.map((a) => a.id)).toEqual([id(1), id(7)]);
    expect(Object.values(buckets).reduce((a, b) => a + b, 0)).toBe(apps.length);
  });

  it('looks at the phone only after the data: an application with both faults is counted once, as invalid', () => {
    const { buckets } = classifyLegacy([app(1, { applicantName: 'x' })], new Set(), new Set([app(1).applicantPhoneE164 as string]), NOW);
    expect(buckets).toEqual({ alreadyImported: 0, noPhone: 0, invalid: 1, expiredNoConsent: 0, duplicatePhone: 0, importable: 0 });
  });

  it('normalises a phone written another way before it compares', () => {
    const { buckets } = classifyLegacy([app(1, { applicantPhoneE164: '0812 3456 7890' })], new Set(), new Set(['+6281234567890']), NOW);
    expect(buckets.duplicatePhone).toBe(1);
  });
});

describe('data held without consent for more than 12 months (D8)', () => {
  const cutoff = '2025-12-30T05:00:00.000Z'; // 12 months before NOW
  const at = (iso: string, over: Partial<LegacyApp> = {}) => classifyLegacy([app(1, { submittedAt: iso, ...over })], new Set(), new Set(), NOW).buckets;
  it('is not imported when there is no consent and the application is older than 12 months', () => {
    expect(at('2025-12-30T04:59:59.000Z', { privacyConsentVersion: null })).toMatchObject({ expiredNoConsent: 1, importable: 0 });
    expect(at('2024-01-01T00:00:00.000Z', { privacyConsentVersion: null })).toMatchObject({ expiredNoConsent: 1, importable: 0 });
    expect(at('2024-01-01T00:00:00.000Z', { privacyConsentVersion: '' })).toMatchObject({ expiredNoConsent: 1, importable: 0 });
  });
  it('is imported at exactly 12 months, when younger, and whenever the applicant saw a policy version', () => {
    expect(at(cutoff, { privacyConsentVersion: null })).toMatchObject({ expiredNoConsent: 0, importable: 1 });
    expect(at('2026-06-01T00:00:00.000Z', { privacyConsentVersion: null })).toMatchObject({ importable: 1 });
    expect(at('2024-01-01T00:00:00.000Z', { privacyConsentVersion: '2026-11-23' })).toMatchObject({ expiredNoConsent: 0, importable: 1 });
  });
  it('still sums to the total with the other buckets', async () => {
    const apps = [app(1, { privacyConsentVersion: null, submittedAt: '2024-01-01T00:00:00.000Z' }), app(2), app(3, { applicantPhoneE164: null })];
    const preview = await previewLegacy(fakeCtx({ imported: [], phones: [] }), apps);
    const counts = await importLegacy(fakeCtx({ imported: [], phones: [] }), ENTITY, apps);
    expect(preview).toMatchObject({ total: 3, expiredNoConsent: 1, noPhone: 1, importable: 1 });
    expect(counts).toMatchObject({ total: 3, expiredNoConsent: 1, noPhone: 1, imported: 1 });
    expect(createProspect).toHaveBeenCalledTimes(1);
  });
});

describe('preview and run reconcile', () => {
  const apps = [app(1), app(2, { stage: 'DOC_VERIFICATION' }), app(3, { stage: 'SURVEY', applicantPhoneE164: null }), app(4), app(5, { applicantName: 'x' })];
  const state = { imported: [id(4)], phones: [app(2).applicantPhoneE164 as string] };

  it('shows each bucket, and what it counts as importable is what the run imports', async () => {
    const preview = await previewLegacy(fakeCtx(state), apps);
    expect(preview).toEqual({ total: 5, byStage: { PENDING: 3, DOC_VERIFICATION: 1, SURVEY: 1 }, alreadyImported: 1, noPhone: 1, invalid: 1, expiredNoConsent: 0, duplicatePhone: 1, importable: 1 });
    const counts = await importLegacy(fakeCtx(state), ENTITY, apps);
    expect(counts.imported).toBe(preview.importable);
    expect(createProspect).toHaveBeenCalledTimes(preview.importable);
    expect(counts).toEqual({ total: 5, imported: 1, failed: 0, remaining: 0, alreadyImported: 1, noPhone: 1, invalid: 1, expiredNoConsent: 0, duplicatePhone: 1 });
    expect(counts.imported + counts.alreadyImported + counts.noPhone + counts.invalid + counts.expiredNoConsent + counts.duplicatePhone + counts.failed + counts.remaining).toBe(counts.total);
  });

  it('counts a failure of one without stopping the rest, and the numbers still add up', async () => {
    createProspect.mockRejectedValueOnce(Object.assign(new Error('Budi 0812'), { name: 'PrismaClientKnownRequestError' }));
    const many = [app(1), app(2), app(3)];
    const counts = await importLegacy(fakeCtx({ imported: [], phones: [] }), ENTITY, many);
    expect(counts).toMatchObject({ imported: 2, failed: 1, total: 3 });
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('Budi');
  });
});

describe('what an imported calon mitra starts from', () => {
  it('dates the record from the application, never later than now, and keeps the original channel in the note', async () => {
    const apps = [
      app(1, { stage: 'SURVEY', firstSource: 'Instagram', proposedName: 'Depot Sehat Bogor' }),
      app(2, { submittedAt: '2027-03-01T00:00:00.000Z' }), // a clock ahead of ours
      app(3, { privacyConsentVersion: null }),
    ];
    await importLegacy(fakeCtx({ imported: [], phones: [] }), ENTITY, apps);
    const [first, second, third] = createProspect.mock.calls.map((c) => c[1] as Record<string, unknown>);
    expect(first).toMatchObject({
      legalEntityId: ENTITY,
      source: 'LEGACY_APPLICATION',
      initialStage: 'QUALIFIED',
      createdAt: new Date('2026-11-01T03:00:00.000Z'),
      createNote: 'impor lamaran lama; sumber awal: Instagram; usulan nama depot: Depot Sehat Bogor',
      stageNote: 'impor lamaran lama',
      proposedDepotName: 'Depot Sehat Bogor',
      capitalRange: 'R250_500M',
    });
    expect(second!.createdAt).toEqual(NOW);
    expect(third).toMatchObject({ createNote: 'impor lamaran lama; sumber awal: tidak ada; usulan nama depot: tidak ada', proposedDepotName: undefined });
    expect((third!.phones as { consent?: unknown }[])[0]!.consent).toBeUndefined();
    expect(JSON.stringify(first)).not.toContain('300000000');
  });

  it('keeps a proposed name that is not 3 to 80 characters out of the record, and cuts a long note part', () => {
    expect(importNote({ firstSource: 'x'.repeat(300), proposedName: '  ' })).toBe(`impor lamaran lama; sumber awal: ${'x'.repeat(100)}; usulan nama depot: tidak ada`);
  });
});

describe('a run is capped, and races are not duplicates', () => {
  it('imports at most IMPORT_CAP applications and says how many are left', async () => {
    const apps = Array.from({ length: IMPORT_CAP + 50 }, (_, i) => app(i + 1));
    const counts = await importLegacy(fakeCtx({ imported: [], phones: [] }), ENTITY, apps);
    expect(createProspect).toHaveBeenCalledTimes(IMPORT_CAP);
    expect(counts).toMatchObject({ imported: IMPORT_CAP, remaining: 50, total: IMPORT_CAP + 50 });
    expect(counts.imported + counts.remaining).toBe(counts.total);
  });

  it('counts an application another run imported in the meantime as already imported, not as a duplicate phone', async () => {
    const state = { imported: [] as string[], phones: [] as string[] };
    createProspect.mockImplementationOnce(async () => {
      state.imported.push(id(1)); // the other run finishes first, with the same phone
      return { ok: false, duplicateOf: id(500) };
    });
    createProspect.mockResolvedValueOnce({ ok: false, duplicateOf: id(501) }); // a real duplicate of someone else
    const counts = await importLegacy(fakeCtx(state), ENTITY, [app(1), app(2)]);
    expect(counts).toMatchObject({ imported: 0, alreadyImported: 1, duplicatePhone: 1, total: 2 });
  });
});
