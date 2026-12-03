import { describe, expect, it, vi } from 'vitest';

import { capPace, decideCapProposal } from './proposals';

// 18 Nov 2026 (WIB): 12 days to the end of the month.
const NOW = new Date('2026-11-18T03:00:00Z');
const ID = '00000000-0000-4000-8000-000000000051';
const who = { sub: '00000000-0000-4000-8000-0000000000a1' };
const manager = { read: true, manage: true, stop: false, role: 'DIREKTUR' };

describe('capPace', () => {
  it('projects the month at the pace of the last 7 days and proposes the next step above it', () => {
    // 1.420.000 spent + 400.000 / 7 * 12 = 2.105.714: past a cap of 1.500.000, so 2.200.000.
    expect(capPace({ capIdr: 1_500_000, spentIdr: 1_420_000, weekIdr: 400_000, teamCapIdr: null }, NOW)).toEqual({ projectedIdr: 2_105_714, newCapIdr: 2_200_000 });
    // Always more than the cap it replaces, even when the projection is just over it.
    expect(capPace({ capIdr: 1_500_000, spentIdr: 1_000_000, weekIdr: 300_000, teamCapIdr: null }, NOW)).toEqual({ projectedIdr: 1_514_286, newCapIdr: 1_600_000 });
  });
  it('proposes nothing when the pace stays under the cap, nothing was spent this week, there is no cap, or the month is over', () => {
    expect(capPace({ capIdr: 1_500_000, spentIdr: 1_000_000, weekIdr: 70_000, teamCapIdr: null }, NOW)).toBeNull();
    expect(capPace({ capIdr: 1_500_000, spentIdr: 2_000_000, weekIdr: 0, teamCapIdr: null }, NOW)).toBeNull();
    expect(capPace({ capIdr: null, spentIdr: 1, weekIdr: 1_000_000, teamCapIdr: null }, NOW)).toBeNull();
    expect(capPace({ capIdr: 1_500_000, spentIdr: 1_400_000, weekIdr: 700_000, teamCapIdr: null }, new Date('2026-11-30T03:00:00Z'))).toBeNull();
  });
  it('never proposes a cap above the team cap, which could not be approved', () => {
    expect(capPace({ capIdr: 1_500_000, spentIdr: 1_420_000, weekIdr: 400_000, teamCapIdr: 2_000_000 }, NOW)).toBeNull();
    expect(capPace({ capIdr: 1_500_000, spentIdr: 1_420_000, weekIdr: 400_000, teamCapIdr: 2_200_000 }, NOW)?.newCapIdr).toBe(2_200_000);
  });
});

describe('capPace across the length of a month', () => {
  const at = (day: string) => new Date(`${day}T03:00:00Z`);
  const pace = (day: string) => capPace({ capIdr: 1, spentIdr: 0, weekIdr: 700, teamCapIdr: null }, at(day));
  it('counts the days still to come in a 28, 29, 30 and 31 day month (100 a day)', () => {
    expect(pace('2027-02-01')?.projectedIdr).toBe(2_700); // 27 days after the 1st of a 28 day February
    expect(pace('2028-02-01')?.projectedIdr).toBe(2_800); // a leap year
    expect(pace('2026-04-01')?.projectedIdr).toBe(2_900);
    expect(pace('2026-01-01')?.projectedIdr).toBe(3_000);
  });
  it('proposes nothing on the last day of any of them: no day is left', () => {
    for (const day of ['2027-02-28', '2028-02-29', '2026-04-30', '2026-01-31']) expect(pace(day), day).toBeNull();
    expect(pace('2028-02-28')).not.toBeNull();
  });
  it('takes the WIB day, not the UTC one (17.00 UTC is already the next day)', () => {
    expect(capPace({ capIdr: 1, spentIdr: 0, weekIdr: 700, teamCapIdr: null }, new Date('2026-04-29T17:00:00Z'))).toBeNull(); // 30 Apr WIB: the last day
    expect(capPace({ capIdr: 1, spentIdr: 0, weekIdr: 700, teamCapIdr: null }, new Date('2026-04-29T16:59:00Z'))?.projectedIdr).toBe(100);
  });
});

describe('decideCapProposal refuses before it touches anything', () => {
  const db = { $transaction: vi.fn() } as never;
  it('needs aiTeamManage and a real id', async () => {
    expect(await decideCapProposal(db, who, { ...manager, manage: false }, ID, true, NOW)).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await decideCapProposal(db, who, manager, 'x', true, NOW)).toEqual({ ok: false, error: 'NO_DRAFT' });
  });
});
