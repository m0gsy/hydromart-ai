import { describe, expect, it } from 'vitest';
import { agentChip, bossLocked, canStop, canSwitchOn, mayReplaceLock, fromMicro, parseIdr, toMicro, type TeamAccess } from './rules';

const access = (role: string, over: Partial<TeamAccess> = {}): TeamAccess => ({ read: true, manage: false, stop: false, role, ...over });
const keuangan = { id: 'keuangan', bossRole: 'FINANCE' };
const DIREKSI = access('DIREKTUR', { manage: true, stop: true });
const SUPER = access('SUPER_ADMIN', { manage: true, stop: true });
const HQ = access('HEAD_OFFICE', { stop: true });
const FINANCE = access('FINANCE');

describe('who may stop an agent', () => {
  it('lets Direksi, SUPER_ADMIN, anyone holding aiTeamStop and the agent boss role stop it', () => {
    for (const a of [DIREKSI, SUPER, HQ, FINANCE]) expect(canStop(a, keuangan), a.role).toBe(true);
  });
  it('does not let a reader who is neither', () => {
    expect(canStop(access('MARKETING'), keuangan)).toBe(false);
  });
});

describe('who may switch an agent on', () => {
  it('is a manager (Direksi, SUPER_ADMIN) when nobody locked it, and nobody else', () => {
    expect(canSwitchOn(DIREKSI, keuangan, null)).toBe(true);
    expect(canSwitchOn(SUPER, keuangan, null)).toBe(true);
    expect(canSwitchOn(HQ, keuangan, null)).toBe(false);
    expect(canSwitchOn(FINANCE, keuangan, null)).toBe(false);
  });
  it('after the boss locked it, is the boss or Direksi, not SUPER_ADMIN or HQ', () => {
    const lock = { lockedByRole: 'FINANCE' };
    expect(canSwitchOn(FINANCE, keuangan, lock)).toBe(true);
    expect(canSwitchOn(DIREKSI, keuangan, lock)).toBe(true);
    expect(canSwitchOn(SUPER, keuangan, lock)).toBe(false);
    expect(canSwitchOn(HQ, keuangan, lock)).toBe(false);
  });
  it('after HQ stopped it, stays with the managers: HQ may stop, never start', () => {
    const lock = { lockedByRole: 'HEAD_OFFICE' };
    expect(canSwitchOn(SUPER, keuangan, lock)).toBe(true);
    expect(canSwitchOn(HQ, keuangan, lock)).toBe(false);
  });
});

describe('the lock an approval never lifts', () => {
  it('is the lock of the agent\'s own boss, and no other', () => {
    expect(bossLocked({ lockedByRole: 'FINANCE' }, keuangan)).toBe(true);
    for (const lock of [null, { lockedByRole: 'DIREKTUR' }, { lockedByRole: 'HEAD_OFFICE' }, { lockedByRole: 'SUPER_ADMIN' }]) expect(bossLocked(lock, keuangan)).toBe(false);
  });
});

describe('the status chip', () => {
  const base = { built: true, switchedOff: false, lock: null, bossRole: 'FINANCE', capped: false, keyReady: true };
  it('follows the order of the Plan', () => {
    expect(agentChip({ ...base, built: false, switchedOff: true })).toBe('BELUM_DIBANGUN');
    expect(agentChip({ ...base, featureOff: true })).toBe('DIBANGUN_MATI');
    expect(agentChip({ ...base, built: false, featureOff: true })).toBe('BELUM_DIBANGUN');
    expect(agentChip({ ...base, switchedOff: true, lock: { lockedByRole: 'FINANCE' } })).toBe('DIKUNCI_ATASAN');
    expect(agentChip({ ...base, switchedOff: true, lock: { lockedByRole: 'DIREKTUR' } })).toBe('DIHENTIKAN');
    expect(agentChip({ ...base, switchedOff: true })).toBe('DIHENTIKAN');
    expect(agentChip({ ...base, capped: true, keyReady: false })).toBe('PLAFON_TERCAPAI');
    expect(agentChip({ ...base, keyReady: false })).toBe('BELUM_AKTIF');
    expect(agentChip(base)).toBe('AKTIF');
  });
});

describe('rupiah of a form', () => {
  it('takes whole rupiah from 1 to 100 million only', () => {
    expect(parseIdr('375000')).toBe(375_000);
    for (const bad of ['', '0', '-1', '1.5', '1e6', '100000001', 'abc', '1 000']) expect(parseIdr(bad), bad).toBeNull();
  });
  it('turns rupiah into micro-rupiah and back', () => {
    expect(toMicro(375_000)).toBe(375_000_000_000n);
    expect(fromMicro(toMicro(375_000))).toBe(375_000);
  });
});

describe('who may replace a lock', () => {
  const lock = { lockedByRole: 'FINANCE' };
  it('lets anyone create a lock where there is none, and replace one that is not the boss', () => {
    expect(mayReplaceLock(null, keuangan, 'SUPER_ADMIN')).toBe(true);
    expect(mayReplaceLock({ lockedByRole: 'HEAD_OFFICE' }, keuangan, 'SUPER_ADMIN')).toBe(true);
  });
  it('keeps the boss lock against SUPER_ADMIN and HQ, and lets only the boss replace it', () => {
    expect(mayReplaceLock(lock, keuangan, 'SUPER_ADMIN')).toBe(false);
    expect(mayReplaceLock(lock, keuangan, 'HEAD_OFFICE')).toBe(false);
    expect(mayReplaceLock(lock, keuangan, 'FINANCE')).toBe(true);
    expect(mayReplaceLock(lock, keuangan, 'DIREKTUR')).toBe(false);
  });
});
