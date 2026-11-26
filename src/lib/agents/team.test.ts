import { describe, expect, it } from 'vitest';
import { scan } from '../../../scripts/repo-rules.mjs';
import { briefingText, type BriefingNumbers } from './team';

const n: BriefingNumbers = { day: '2026-11-27', openFlags: 3, playbookDrafts: 1, targetsWaiting: 2, teamSpentIdr: 120_000, teamCapIdr: 1_500_000, omzetYesterdayIdr: 45_200_000 };

describe('the morning briefing sentence', () => {
  it('is a template of the counted numbers, ending with the label', () => {
    const text = briefingText(n, true);
    expect(text).toContain('Omzet kemarin Rp45.200.000.');
    expect(text).toContain('3 tanda dari agen Keuangan');
    expect(text).toContain('Rp120.000 dari plafon Rp1.500.000');
    expect(text.endsWith('bukan keputusan.')).toBe(true);
    expect(scan('briefing.txt', text)).toEqual([]);
  });

  it('leaves the count of flags out for someone who may not see them', () => {
    expect(briefingText(n, false)).not.toContain('tanda dari agen Keuangan');
  });

  it('says an omzet it could not read is unreadable, never 0', () => {
    const text = briefingText({ ...n, omzetYesterdayIdr: null, teamCapIdr: null }, true);
    expect(text).toContain('Omzet kemarin belum bisa dibaca.');
    expect(text).not.toContain('Rp0');
    expect(text).not.toContain('plafon');
  });
});
