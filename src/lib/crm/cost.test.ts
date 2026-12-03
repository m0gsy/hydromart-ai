import { describe, expect, it } from 'vitest';
import type { Prisma } from '@/generated/prisma/client';

import { SOURCE_GROUPS } from './board';
import { COST_GROUPS, COSTED_SOURCES, monthCosts, NO_COST, NO_LEADS, perLeadLine } from './cost';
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

  it('reads a cost row of 0 as Rp0, not as missing', () => {
    expect(perLeadLine('Pameran', 4, [{ source: 'EVENT', amountIdr: 0 }])).toBe('Biaya per lead Rp0');
  });

  it('keeps WhatsApp organic and never asks for its cost', () => {
    expect(perLeadLine('WhatsApp', 11, [{ source: 'WA_NUMBER_3', amountIdr: 9_999 }])).toBe('Biaya per lead Rp0 (organik)');
    expect(perLeadLine('WhatsApp', 0, [])).toBe(NO_LEADS);
  });
});

describe('the month of a week', () => {
  it('counts a week by its Monday: 1 Dec in December, 30 Nov in November', async () => {
    const weeks = ['2026-11-30', '2026-12-07', '2026-12-01'];
    const seen: unknown[] = [];
    const tx = { leadSourceCost: { findMany: async (a: { where: { weekStart: { gte: string; lt: string } } }) => { seen.push(a.where.weekStart); return weeks.filter((w) => w >= a.where.weekStart.gte && w < a.where.weekStart.lt).map((w) => ({ source: 'LEAD_ADS', amountIdr: Number(w.slice(-2)) })); } } } as unknown as Prisma.TransactionClient;
    expect((await monthCosts(tx, '2026-12-01')).map((c) => c.amountIdr)).toEqual([7, 1]);
    expect((await monthCosts(tx, '2026-11-01')).map((c) => c.amountIdr)).toEqual([30]);
    expect(seen[0]).toEqual({ gte: '2026-12-01', lt: '2027-01-01' });
  });
});
