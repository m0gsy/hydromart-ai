import { describe, expect, it } from 'vitest';

import { agentChip, type Chip } from './rules';
import {
  agentHeadline,
  breakdown,
  briefingHeadline,
  capDate,
  capPercent,
  checkReasons,
  contactSentence,
  filterOf,
  isControl,
  listHeadline,
  sortAgents,
  matches,
  pace,
  paceOf,
  statusOf,
  STATUS,
  type StatusId,
} from './tim';

const at = (iso: string) => new Date(iso);

describe('the status word of an agent', () => {
  const cases: [Chip, string | null, StatusId, string][] = [
    ['AKTIF', 'DONE', 'BERJALAN', 'Berjalan'],
    ['AKTIF', null, 'BERJALAN', 'Berjalan'],
    ['AKTIF', 'FAILED', 'GAGAL', 'Gagal'],
    ['DIHENTIKAN', 'DONE', 'DIJEDA', 'Dijeda oleh manusia'],
    ['DIKUNCI_ATASAN', null, 'MATI', 'Mati'],
    ['DIBANGUN_MATI', null, 'MATI', 'Mati'],
    ['PLAFON_TERCAPAI', 'DONE', 'PLAFON', 'Plafon tercapai'],
    ['BELUM_AKTIF', null, 'BELUM_AKTIF', 'Belum aktif'],
    ['BELUM_DIBANGUN', null, 'BELUM_DIBANGUN', 'Belum dibangun'],
  ];
  it.each(cases)('%s with last outcome %s is %s', (chip, outcome, id, text) => {
    expect(statusOf(chip, outcome)).toBe(id);
    expect(STATUS[id].text).toBe(text);
  });

  it('is built from the chip the registry already derives (running and ready is only "Berjalan")', () => {
    const base = { built: true, switchedOff: false, lock: null, bossRole: 'MARKETING', capped: false, keyReady: true };
    expect(statusOf(agentChip(base), null)).toBe('BERJALAN');
    expect(statusOf(agentChip({ ...base, switchedOff: true }), null)).toBe('DIJEDA');
    expect(statusOf(agentChip({ ...base, switchedOff: true, lock: { lockedByRole: 'MARKETING' } }), null)).toBe('MATI');
    expect(statusOf(agentChip({ ...base, built: false }), null)).toBe('BELUM_DIBANGUN');
  });
});

describe('which agents need a check', () => {
  const a = { built: true, spentIdr: 0, capIdr: 1_000_000, lastOutcome: 'DONE' as string | null };
  it('is cost at 90 % of the cap or more', () => {
    expect(checkReasons({ ...a, spentIdr: 899_999 })).toEqual([]);
    expect(checkReasons({ ...a, spentIdr: 900_000 })).toEqual([{ kind: 'cost', percent: 90 }]);
    expect(checkReasons({ ...a, spentIdr: 1_420_000 })).toEqual([{ kind: 'cost', percent: 142 }]);
  });
  it('is a latest work that failed', () => {
    expect(checkReasons({ ...a, lastOutcome: 'FAILED' })).toEqual([{ kind: 'failed' }]);
    expect(checkReasons({ ...a, lastOutcome: null })).toEqual([]);
  });
  it('is an approval under 70 %, never one that is not there (too few decisions) and never at exactly 70', () => {
    expect(checkReasons({ ...a, approval: 69 })).toEqual([{ kind: 'approval', percent: 69 }]);
    expect(checkReasons({ ...a, approval: 70 })).toEqual([]);
    expect(checkReasons({ ...a, approval: null })).toEqual([]);
    expect(checkReasons({ ...a, approval: 58, lastOutcome: 'FAILED', spentIdr: 950_000 })).toHaveLength(3);
    expect(checkReasons({ ...a, built: false, approval: 10 })).toEqual([]);
  });
  it('can be both, and is never so for an agent without a cap or one that is not built', () => {
    expect(checkReasons({ ...a, spentIdr: 950_000, lastOutcome: 'FAILED' })).toHaveLength(2);
    expect(checkReasons({ ...a, capIdr: null, spentIdr: 9_000_000 })).toEqual([]);
    expect(checkReasons({ ...a, built: false, spentIdr: 990_000, lastOutcome: 'FAILED' })).toEqual([]);
  });
  it('knows the control entries, which are never work', () => {
    for (const k of ['STOPPED', 'STARTED', 'CAP_SET', 'SETTINGS_SET']) expect(isControl(k)).toBe(true);
    expect(isControl('AD_DRAFT')).toBe(false);
  });
});

describe('the pace of the cap', () => {
  it('is cap x days gone / days in the month, counted to yesterday (Rp7,40 jt on 18 Nov = 17/30)', () => {
    expect(pace(7_400_000, at('2026-11-18T03:00:00Z'))).toBe(4_193_333);
    expect(pace(1_500_000, at('2026-11-18T03:00:00Z'))).toBe(850_000);
  });
  it('says nothing on the 1st, when no day is gone, and without a cap', () => {
    expect(pace(1_500_000, at('2026-11-01T03:00:00Z'))).toBeNull();
    expect(pace(null, at('2026-11-18T03:00:00Z'))).toBeNull();
  });
  it('uses the WIB day, not the UTC day: 17.30 UTC on the 17th is already the 18th in Jakarta', () => {
    expect(pace(3_000_000, at('2026-11-17T17:30:00Z'))).toBe(1_700_000);
  });
  it('is over or under the pace', () => {
    expect(paceOf(4_980_000, 7_400_000, at('2026-11-18T03:00:00Z'))).toEqual({ runningCap: 4_193_333, over: true });
    expect(paceOf(800_000, 1_500_000, at('2026-11-18T03:00:00Z'))?.over).toBe(false);
    expect(paceOf(1, null, at('2026-11-18T03:00:00Z'))).toBeNull();
  });
  it('rounds the share of the cap to a whole percent', () => {
    expect(capPercent(1_420_000, 1_500_000)).toBe(95);
    expect(capPercent(1, 0)).toBeNull();
    expect(capPercent(5, null)).toBeNull();
  });
});

describe('the day the cap is passed at the pace of 7 days', () => {
  it('is today plus what is left over the daily rate, only inside this month', () => {
    // Rp80.000 left, Rp400.000 in 7 days = about Rp57.143 a day: two days from the 18th.
    expect(capDate(1_420_000, 1_500_000, 400_000, at('2026-11-18T03:00:00Z'))).toBe('2026-11-20');
  });
  it('is left out without a real rate, when the cap is already passed, or when it falls in another month', () => {
    expect(capDate(1_420_000, 1_500_000, 0, at('2026-11-18T03:00:00Z'))).toBeNull();
    expect(capDate(1_600_000, 1_500_000, 400_000, at('2026-11-18T03:00:00Z'))).toBeNull();
    expect(capDate(100_000, 1_500_000, 70_000, at('2026-11-18T03:00:00Z'))).toBeNull();
    expect(capDate(0, null, 400_000, at('2026-11-18T03:00:00Z'))).toBeNull();
  });
});

describe('the filter and the sentences', () => {
  const rows = [
    { name: 'Iklan', built: true, status: 'BERJALAN' as StatusId, reasons: [{ kind: 'cost' as const, percent: 95 }], needsCheck: true },
    { name: 'Follow-up', built: true, status: 'DIJEDA' as StatusId, reasons: [], needsCheck: false },
    { name: 'Proposal', built: true, status: 'GAGAL' as StatusId, reasons: [{ kind: 'failed' as const }], needsCheck: true },
    { name: 'Penagihan', built: true, status: 'MATI' as StatusId, reasons: [], needsCheck: false },
    { name: 'Kepatuhan', built: false, status: 'BELUM_DIBANGUN' as StatusId, reasons: [], needsCheck: false },
  ];
  it('reads ?tampil= and falls back to all', () => {
    expect(filterOf('dicek')).toBe('dicek');
    expect(filterOf('dijeda')).toBe('dijeda');
    expect(filterOf('x')).toBe('semua');
    expect(filterOf(undefined)).toBe('semua');
  });
  it('counts "Perlu dicek" and "Dijeda atau mati" (not the unbuilt ones)', () => {
    expect(rows.filter((r) => matches(r, 'dicek')).map((r) => r.name)).toEqual(['Iklan', 'Proposal']);
    expect(rows.filter((r) => matches(r, 'dijeda')).map((r) => r.name)).toEqual(['Follow-up', 'Penagihan']);
    expect(rows.filter((r) => matches(r, 'semua'))).toHaveLength(5);
  });
  it('breaks down the built agents that are not running', () => {
    expect(breakdown(rows)).toBe('1 dijeda oleh manusia, 1 gagal, 1 mati');
  });
  it('writes the headline from the facts, or "Semua agen bekerja normal."', () => {
    expect(listHeadline(rows)).toBe('Kerja terakhir Proposal gagal dan Iklan hampir mencapai plafon.');
    expect(listHeadline([{ name: 'Iklan', built: true, status: 'BERJALAN', reasons: [] }])).toBe('Semua agen bekerja normal.');
    expect(listHeadline([{ name: 'Iklan', built: true, status: 'PLAFON', reasons: [{ kind: 'cost', percent: 100 }] }])).toBe('Iklan sudah mencapai plafon.');
  });
  it('groups the phrases per agent and names at most two, the most severe first', () => {
    const r = (name: string, status: StatusId, reasons: Parameters<typeof listHeadline>[0][number]['reasons']) => ({ name, built: true, status, reasons });
    expect(listHeadline([r('Follow-up', 'DIJEDA', [{ kind: 'approval', percent: 58 }]), r('Iklan', 'BERJALAN', [{ kind: 'cost', percent: 95 }])])).toBe('Iklan hampir mencapai plafon dan Follow-up sering ditolak dan sedang dijeda.');
    expect(listHeadline([r('A', 'BERJALAN', [{ kind: 'approval', percent: 60 }]), r('B', 'GAGAL', [{ kind: 'failed' }]), r('C', 'BERJALAN', [{ kind: 'cost', percent: 91 }])])).toBe('Kerja terakhir B gagal dan C hampir mencapai plafon.');
    expect(listHeadline([r('Proposal', 'GAGAL', [{ kind: 'failed' }, { kind: 'approval', percent: 50 }])])).toBe('Kerja terakhir Proposal gagal dan sering ditolak.');
  });
  it('orders agents: to check (most severe first), working, paused or off, then not built; roster order within a group', () => {
    const r = (name: string, status: StatusId, reasons: Parameters<typeof listHeadline>[0][number]['reasons'] = [], built = true) => ({ name, built, status, reasons });
    const roster = [
      r('Kepala Tim', 'BERJALAN'),
      r('Keuangan', 'MATI'),
      r('Kepatuhan', 'BELUM_DIBANGUN', [], false),
      r('Riset', 'BERJALAN'),
      r('Konten', 'BERJALAN', [{ kind: 'approval', percent: 64 }]),
      r('Follow-up', 'DIJEDA', [{ kind: 'approval', percent: 58 }]),
      r('Proposal', 'GAGAL', [{ kind: 'failed' }]),
      r('Iklan', 'BERJALAN', [{ kind: 'cost', percent: 95 }]),
      r('Jeda', 'DIJEDA'),
    ];
    expect(sortAgents(roster).map((x) => x.name)).toEqual(['Proposal', 'Iklan', 'Follow-up', 'Konten', 'Kepala Tim', 'Riset', 'Keuangan', 'Jeda', 'Kepatuhan']);
    expect(roster[0]?.name).toBe('Kepala Tim'); // the input is not changed
  });
  it('adds the rejections of 30 days to the agent headline, with the main rule only when given', () => {
    const base = { name: 'Konten', status: 'BERJALAN' as const, percent: 79, lastAt: '18 Nov 08.45 WIB' };
    expect(agentHeadline({ ...base, rejection: { n: 9, of: 25, cause: 'Versi prospektus' } })).toBe('Agen Konten berjalan. Biaya bulan ini 79% dari plafon. 9 dari 25 hasilnya ditolak dalam 30 hari, sebagian besar karena versi prospektus. Kerja terakhir 18 Nov 08.45 WIB.');
    expect(agentHeadline({ ...base, rejection: { n: 9, of: 25, cause: null } })).toBe('Agen Konten berjalan. Biaya bulan ini 79% dari plafon. 9 dari 25 hasilnya ditolak dalam 30 hari. Kerja terakhir 18 Nov 08.45 WIB.');
  });
  it('writes the agent headline and the briefing sentences', () => {
    expect(agentHeadline({ name: 'Konten', status: 'BERJALAN', percent: 79, lastAt: '18 Nov 08.45 WIB' })).toBe('Agen Konten berjalan. Biaya bulan ini 79% dari plafon. Kerja terakhir 18 Nov 08.45 WIB.');
    expect(agentHeadline({ name: 'Konten', status: 'BELUM_DIBANGUN', percent: null, lastAt: null })).toBe('Agen Konten belum dibangun. Belum ada kerja tercatat.');
    expect(briefingHeadline(3)).toBe('Tiga hal menunggu keputusan Anda pagi ini.');
    expect(briefingHeadline(10)).toBe('10 hal menunggu keputusan Anda pagi ini.');
    expect(briefingHeadline(0)).toBe('Tidak ada hal yang menunggu keputusan Anda pagi ini.');
    expect(briefingHeadline(null)).toContain('belum bisa dibaca');
    expect(contactSentence({ onTime: 5, of: 7 })).toBe('Dari 7 lead kemarin, 5 dikontak dalam 2 jam kerja.');
    expect(contactSentence({ onTime: 0, of: 0 })).toBeNull();
    expect(contactSentence(null)).toBeNull();
  });
});
