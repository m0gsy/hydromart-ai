import { describe, expect, it } from 'vitest';

import { SOURCE_GROUPS } from './board';
import { COST_GROUPS, COSTED_SOURCES, NO_COST, NO_LEADS, perLeadLine } from './cost';
import { SOURCE } from './labels';

describe('cost per lead by group', () => {
  it('has the same groups as the board, and every source in exactly one', () => {
    expect(COST_GROUPS.map((g) => g.group)).toEqual([...SOURCE_GROUPS]);
    for (const s of Object.keys(SOURCE)) expect(COST_GROUPS.filter((g) => (g.sources as readonly string[]).includes(s))).toHaveLength(1);
    expect(COSTED_SOURCES).not.toContain('WA_NUMBER_3');
    expect(COSTED_SOURCES).toContain('B2B_RISET');
  });

  it('divides the month cost by the leads and never turns a missing cost into Rp0', () => {
    const costs = [{ source: 'LEAD_ADS' as const, amountIdr: 1_000_000 }, { source: 'LEAD_ADS' as const, amountIdr: 1_840_000 }, { source: 'EVENT' as const, amountIdr: 7_600_000 }];
    expect(perLeadLine('Iklan', 20, costs)).toBe('Biaya per lead Rp142.000');
    expect(perLeadLine('Pameran', 4, costs)).toBe('Biaya per lead Rp1,9 jt');
    expect(perLeadLine('Riset B2B (badan usaha)', 6, costs)).toBe(NO_COST);
    expect(perLeadLine('Referral (kode mitra)', 0, [])).toBe(NO_COST);
    expect(perLeadLine('Iklan', 0, costs)).toBe(NO_LEADS);
  });

  it('keeps WhatsApp organic and never asks for its cost', () => {
    expect(perLeadLine('WhatsApp', 11, [{ source: 'WA_NUMBER_3', amountIdr: 9_999 }])).toBe('Biaya per lead Rp0 (organik)');
    expect(perLeadLine('WhatsApp', 0, [])).toBe(NO_LEADS);
  });
});
