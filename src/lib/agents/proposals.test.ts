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

describe('decideCapProposal refuses before it touches anything', () => {
  const db = { $transaction: vi.fn() } as never;
  it('needs aiTeamManage and a real id', async () => {
    expect(await decideCapProposal(db, who, { ...manager, manage: false }, ID, true, NOW)).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await decideCapProposal(db, who, manager, 'x', true, NOW)).toEqual({ ok: false, error: 'NO_DRAFT' });
  });
});
