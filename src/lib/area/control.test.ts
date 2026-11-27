import { describe, expect, it, vi } from 'vitest';

import type { PrismaClient } from '@/generated/prisma/client';
import type { TeamAccess } from '@/lib/agents/rules';

import { addMonths, importHouseholds, monthAllowed, saveAssumptions, type SaveInput } from './control';

const WHO = { sub: '00000000-0000-4000-8000-000000000001', role: 'DIREKTUR' };
const manage: TeamAccess = { read: true, manage: true, stop: true, role: 'DIREKTUR' };
const viewer: TeamAccess = { read: true, manage: false, stop: false, role: 'FINANCE' };
const superAdmin: TeamAccess = { read: true, manage: true, stop: true, role: 'SUPER_ADMIN' };
const NOW = new Date('2026-11-27T05:00:00Z');
/** A database that fails the test if anything reaches it: every refusal here comes before a write. */
const untouched = new Proxy({}, { get: () => { throw new Error('the database was touched'); } }) as unknown as PrismaClient;
const input = (over: Partial<SaveInput> = {}): SaveInput => ({ effectiveFrom: '2026-12', note: 'Hasil rapat', fromSurvey: false, posted: { 'v:hppIdr|all': '2600' }, ...over });
const save = (over: Partial<SaveInput> = {}, access = manage) => saveAssumptions(untouched, WHO, access, input(over), NOW);

describe('saving a version of the assumptions: refusals', () => {
  it('refuses a role that may not manage, before anything', async () => {
    expect(await save({}, viewer)).toEqual({ ok: false, error: 'NOT_ALLOWED', detail: undefined });
  });

  it('refuses a month before 2026-01, one more than 24 months ahead, and one that is not a month', async () => {
    expect(monthAllowed('2025-12', NOW)).toBe(false);
    expect(monthAllowed('2026-01', NOW)).toBe(true);
    expect(monthAllowed('2028-11', NOW)).toBe(true);
    expect(monthAllowed('2028-12', NOW)).toBe(false);
    expect(monthAllowed('2026-13', NOW)).toBe(false);
    expect(monthAllowed('26-12', NOW)).toBe(false);
    for (const effectiveFrom of ['2025-12', '2028-12', '', 'nov']) expect(await save({ effectiveFrom })).toMatchObject({ ok: false, error: 'BAD_MONTH' });
  });

  it('refuses an empty reason and one over 300 characters', async () => {
    expect(await save({ note: '  ' })).toMatchObject({ error: 'NOTE_REQUIRED' });
    expect(await save({ note: 'x'.repeat(301) })).toMatchObject({ error: 'NOTE_REQUIRED' });
  });

  it('refuses a value outside its bounds and names the key', async () => {
    expect(await save({ posted: { 'v:conversion|cat:kos': '101' } })).toEqual({ ok: false, error: 'BAD_ASSUMPTION', detail: { key: 'conversion' } });
    expect(await save({ posted: { 'v:priceIdr|seg:GROSIR': '10' } })).toMatchObject({ error: 'BAD_ASSUMPTION', detail: { key: 'priceIdr' } });
    expect(await save({ posted: { 'v:weeksPerMonth|all': 'abc' } })).toMatchObject({ error: 'BAD_ASSUMPTION' });
    expect(await save({ posted: { 't:segment|cat:kos': 'MURAH' } })).toMatchObject({ error: 'BAD_ASSUMPTION', detail: { key: 'segment' } });
  });

  it('leaves households to SUPER_ADMIN: a Direksi may not post them through the form', async () => {
    expect(await save({ posted: { 'v:households|kec:3171010': '85000' } })).toMatchObject({ ok: false, error: 'NOT_ALLOWED' });
  });

  it('refuses a key or a scope that is not in the definition', async () => {
    expect(await save({ posted: { 'v:nothing|all': '1' } })).toMatchObject({ error: 'BAD_ASSUMPTION' });
    expect(await save({ posted: { 'v:priceIdr|all': '1000' } })).toMatchObject({ error: 'BAD_ASSUMPTION', detail: { key: 'priceIdr' } });
    expect(await save({ posted: { 'v:conversion|kec:12': '10' } })).toMatchObject({ error: 'BAD_ASSUMPTION' });
  });
});

describe('importing BPS households: refusals', () => {
  const imp = (text: string, access = superAdmin) => importHouseholds(untouched, WHO, access, text, NOW);

  it('refuses Direksi: only SUPER_ADMIN imports BPS households (owner, 27 Nov)', async () => {
    expect(await imp('kecamatanCode,households\r\n3171010,1000\r\n', manage)).toMatchObject({ error: 'NOT_ALLOWED' });
  });

  it('refuses a role that may not manage', async () => {
    expect(await imp('kecamatanCode,households\r\n3171010,1000\r\n', viewer)).toMatchObject({ error: 'NOT_ALLOWED' });
  });

  it('refuses a wrong header, a bad code, a bad number and a repeated code, with the line', async () => {
    expect(await imp('kode,rumah\r\n3171010,1000\r\n')).toEqual({ ok: false, error: 'BAD_HOUSEHOLDS', detail: { n: 1 } });
    expect(await imp('kecamatanCode,households\r\n31710,1000\r\n')).toEqual({ ok: false, error: 'BAD_HOUSEHOLDS', detail: { n: 2 } });
    expect(await imp('kecamatanCode,households\r\n3171010,0\r\n')).toMatchObject({ error: 'BAD_HOUSEHOLDS', detail: { n: 2 } });
    expect(await imp('kecamatanCode,households\r\n3171010,2000001\r\n')).toMatchObject({ error: 'BAD_HOUSEHOLDS', detail: { n: 2 } });
    expect(await imp('kecamatanCode,households\r\n3171010,10\r\n3171011,12\r\n3171010,13\r\n')).toMatchObject({ error: 'BAD_HOUSEHOLDS', detail: { n: 4 } });
    expect(await imp('kecamatanCode,households\r\n')).toMatchObject({ error: 'BAD_HOUSEHOLDS' });
  });

  it('refuses more than 1,000 rows and a column that looks personal', async () => {
    const many = `kecamatanCode,households\r\n${Array.from({ length: 1001 }, (_, i) => `${String(1000000 + i)},10`).join('\r\n')}\r\n`;
    expect(await imp(many)).toMatchObject({ error: 'BAD_HOUSEHOLDS' });
    expect(await imp('kecamatanCode,households,alamat\r\n3171010,10,x\r\n')).toMatchObject({ error: 'PII_COLUMN', detail: { kolom: 'alamat' } });
  });
});

describe('the version number and the month', () => {
  it('adds months across a year end', () => {
    expect(addMonths('2026-11', 24)).toBe('2028-11');
    expect(addMonths('2026-12', 1)).toBe('2027-01');
    expect(addMonths('2026-01', 0)).toBe('2026-01');
  });
});

describe('a save is one transaction', () => {
  it('writes a full snapshot as a new version and keeps the sources of what did not change', async () => {
    const created: unknown[] = [];
    const values: { key: string; scope: string; source: string; num: number | null }[][] = [];
    const tx = {
      $executeRaw: vi.fn(async () => 1),
      assumptionVersion: {
        findFirst: vi.fn(async () => ({ id: 'v1', number: 1, effectiveFrom: '2026-11' })),
        aggregate: vi.fn(async () => ({ _max: { number: 1 } })),
        create: vi.fn(async (a: unknown) => {
          created.push(a);
          return { id: 'v2' };
        }),
      },
      assumptionValue: {
        findMany: vi.fn(async () => [{ key: 'hppIdr', scope: 'all', num: { toString: () => '2500.0000' }, text: null, source: 'SURVEY' }]),
        createMany: vi.fn(async (a: { data: (typeof values)[number] }) => {
          values.push(a.data);
          return { count: a.data.length };
        }),
      },
    };
    const db = { $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx) } as unknown as PrismaClient;
    const r = await saveAssumptions(db, WHO, manage, input({ posted: { 'v:variableCostIdr|all': '1200' }, fromSurvey: true }), NOW);
    expect(r).toEqual({ ok: true, done: 'VERSION_SAVED', detail: { nomor: 2, bulan: '2026-12' } });
    expect(created[0]).toMatchObject({ data: { number: 2, effectiveFrom: '2026-12', note: 'Hasil rapat', fromSurvey: true, createdBy: WHO.sub, createdByRole: 'DIREKTUR' } });
    const rows = values[0] ?? [];
    expect(rows.find((v) => v.key === 'variableCostIdr')).toMatchObject({ num: 1200, source: 'SURVEY' });
    expect(rows.find((v) => v.key === 'hppIdr')).toMatchObject({ num: 2500, source: 'SURVEY' });
    expect(rows.find((v) => v.key === 'conversion' && v.scope === 'cat:kos')).toMatchObject({ source: 'ASSUMED' });
    expect(rows.length).toBeGreaterThan(60);
  });

  it('says nothing changed when every posted value equals the one in force', async () => {
    const tx = {
      $executeRaw: vi.fn(async () => 1),
      assumptionVersion: { findFirst: vi.fn(async () => null), aggregate: vi.fn(), create: vi.fn() },
      assumptionValue: { findMany: vi.fn(), createMany: vi.fn() },
    };
    const db = { $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx) } as unknown as PrismaClient;
    expect(await saveAssumptions(db, WHO, manage, input({ posted: { 'v:hppIdr|all': '2500', 'v:conversion|cat:kos': '10' } }), NOW)).toMatchObject({ error: 'NO_CHANGE' });
    expect(tx.assumptionVersion.create).not.toHaveBeenCalled();
  });

  it('refuses a ramp that falls, and writes nothing', async () => {
    const tx = {
      $executeRaw: vi.fn(async () => 1),
      assumptionVersion: { findFirst: vi.fn(async () => null), aggregate: vi.fn(), create: vi.fn() },
      assumptionValue: { findMany: vi.fn(), createMany: vi.fn() },
    };
    const db = { $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx) } as unknown as PrismaClient;
    expect(await saveAssumptions(db, WHO, manage, input({ posted: { 'v:ramp|ramp:1': '90' } }), NOW)).toMatchObject({ error: 'BAD_RAMP' });
    expect(tx.assumptionVersion.create).not.toHaveBeenCalled();
  });
});
