import { afterEach, describe, expect, it, vi } from 'vitest';

import { accountProblem, accountToken, decideAccount, holderMatchesEntity, maskAccount, mayEnterAccount, maySeeFullAccount, saveAccount, type AccountInput } from './accounts';

vi.mock('@/lib/alarm', () => ({ sendAlarm: vi.fn(async () => true) }));
const { sendAlarm } = await import('@/lib/alarm');

const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const ENTITY = { id: ID(1), name: 'PT Hydromart Kelola Profesional' };
const INPUT: AccountInput = { bankName: 'Bank Contoh', accountNumber: '1234567890', accountHolder: 'PT. Hydromart  Kelola Profesional', evidenceRef: 'Surat bank 12/2026', evidenceSha256: '', effectiveFrom: '2026-12-01' };
const manager = { read: true, manage: true, stop: true, role: 'DIREKTUR' };
const finance = { read: true, manage: false, stop: false, role: 'FINANCE' };

afterEach(() => {
  delete process.env.INVOICES_ENABLED;
  vi.clearAllMocks();
});

describe('holderMatchesEntity', () => {
  it('ignores case, spaces and the dots of PT., and refuses a personal name', () => {
    expect(holderMatchesEntity('PT. Hydromart  Kelola Profesional', ENTITY.name)).toBe(true);
    expect(holderMatchesEntity('p.t. HYDROMART KELOLA PROFESIONAL', ENTITY.name)).toBe(true);
    expect(holderMatchesEntity('Budi Santoso', ENTITY.name)).toBe(false);
    expect(holderMatchesEntity('Hydromart Kelola', ENTITY.name)).toBe(false);
    expect(holderMatchesEntity('', '')).toBe(false);
  });
});

describe('accountProblem', () => {
  it('takes a good input, names the shape or the holder', () => {
    expect(accountProblem(INPUT, ENTITY.name)).toBeNull();
    expect(accountProblem({ ...INPUT, accountNumber: '12AB5' }, ENTITY.name)).toBe('BAD_ACCOUNT');
    expect(accountProblem({ ...INPUT, accountNumber: '1234' }, ENTITY.name)).toBe('BAD_ACCOUNT');
    expect(accountProblem({ ...INPUT, effectiveFrom: '2026-02-30' }, ENTITY.name)).toBe('BAD_ACCOUNT');
    expect(accountProblem({ ...INPUT, evidenceSha256: 'zz' }, ENTITY.name)).toBe('BAD_ACCOUNT');
    expect(accountProblem({ ...INPUT, accountHolder: 'Budi Santoso' }, ENTITY.name)).toBe('HOLDER_MISMATCH');
  });
});

describe('masking and roles', () => {
  it('shows the last 4 digits, the whole number to Finance only', () => {
    expect(maskAccount('1234567890')).toBe('******7890');
    expect(maskAccount('123')).toBe('123');
    expect(maySeeFullAccount('FINANCE')).toBe(true);
    expect(maySeeFullAccount('DIREKTUR')).toBe(false);
    expect(mayEnterAccount('FINANCE', finance)).toBe(true);
    expect(mayEnterAccount('MARKETING', { ...finance, role: 'MARKETING' })).toBe(false);
    expect(mayEnterAccount('DIREKTUR', manager)).toBe(true);
  });
});

describe('accountToken', () => {
  const row = { status: 'PENDING', bankName: 'B', accountNumber: '12345', accountHolder: 'H', evidenceRef: 'E', evidenceSha256: null, effectiveFrom: '2026-12-01', submittedAt: new Date('2026-12-01T00:00:00Z') };
  it('changes with any word the approver read', () => {
    expect(accountToken(row)).toBe(accountToken({ ...row }));
    expect(accountToken({ ...row, accountNumber: '12346' })).not.toBe(accountToken(row));
    expect(accountToken({ ...row, submittedAt: new Date('2026-12-02T00:00:00Z') })).not.toBe(accountToken(row));
  });
});

describe('the services refuse before touching the database', () => {
  const db = {} as never;
  it('are closed without INVOICES_ENABLED', async () => {
    expect(await saveAccount(db, [ENTITY.id], { sub: ID(2), role: 'FINANCE' }, finance, ENTITY, '', INPUT)).toEqual({ ok: false, error: 'OFF' });
    expect(await decideAccount(db, [ENTITY.id], { sub: ID(3), role: 'DIREKTUR' }, manager, ENTITY, ID(4), 'APPROVED', '', 'x')).toEqual({ ok: false, error: 'OFF' });
  });

  it('refuse a role that may not enter or decide, an entity that is not theirs, and a holder that is not the PT', async () => {
    process.env.INVOICES_ENABLED = 'true';
    const marketing = { ...finance, role: 'MARKETING' };
    expect(await saveAccount(db, [ENTITY.id], { sub: ID(2), role: 'MARKETING' }, marketing, ENTITY, '', INPUT)).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await saveAccount(db, [], { sub: ID(2), role: 'FINANCE' }, finance, ENTITY, '', INPUT)).toEqual({ ok: false, error: 'NO_ENTITY' });
    expect(await saveAccount(db, [ENTITY.id], { sub: ID(2), role: 'FINANCE' }, finance, ENTITY, '', { ...INPUT, accountHolder: 'Budi' })).toEqual({ ok: false, error: 'HOLDER_MISMATCH' });
    expect(await decideAccount(db, [ENTITY.id], { sub: ID(2), role: 'FINANCE' }, finance, ENTITY, ID(4), 'APPROVED', '', 'x')).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await decideAccount(db, [ENTITY.id], { sub: ID(3), role: 'DIREKTUR' }, manager, ENTITY, ID(4), 'REJECTED', ' ', '')).toEqual({ ok: false, error: 'NOTE_REQUIRED' });
    expect(sendAlarm).not.toHaveBeenCalled();
  });
});
