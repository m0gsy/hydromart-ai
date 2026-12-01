import { describe, expect, it } from 'vitest';

import { change } from '@/lib/read/format';

import { cashCard, galonFmt, lastWeekLabel, omzetFmt, pesananFmt, targetCard } from './cards';

describe('the target cards, from the PDF numbers (pages 7 to 10)', () => {
  it('omzet (network): Rp9,43 jt, Target Rp9,50 jt, Selasa lalu +5,7%, a 7-day line', () => {
    const c = targetCard({
      question: 'Apakah omzet kemarin mencapai target?',
      label: 'Omzet, Selasa 17 Nov',
      fmt: omzetFmt,
      value: 9_430_000,
      target: 9_500_000,
      pastLabel: lastWeekLabel('Selasa', '2026-11-10'),
      past: 8_920_000,
      trend: [9, 9.2, null, 9.4],
      source: 's',
    });
    expect(c.value).toBe('Rp9,43 jt');
    expect(c.target).toBe('Target Rp9,50 jt');
    expect(c.comparisons).toEqual([{ label: 'Selasa lalu, 10 Nov', value: 'Rp8,92 jt', note: '+5,7%' }]);
    expect(c.trend).toEqual([9, 9.2, 9.4]);
    expect(c.bullet).toMatchObject({ value: 9_430_000, target: 9_500_000 });
  });

  it('pesanan: 386 pesanan of 400, Selasa lalu 371 +4,0%, median depot per depot', () => {
    const c = targetCard({ question: 'q', label: 'l', fmt: pesananFmt, value: 386, target: 400, pastLabel: 'Selasa lalu, 10 Nov', past: 371, extra: [{ label: 'Median depot', value: '42 pesanan per depot' }], source: 's' });
    expect(c.value).toBe('386 pesanan');
    expect(c.target).toBe('Target 400 pesanan');
    expect(c.comparisons?.[0]).toMatchObject({ value: '371 pesanan', note: '+4,0%' });
    expect(c.comparisons?.[1]).toEqual({ label: 'Median depot', value: '42 pesanan per depot' });
  });

  it('galon: 1.428 galon, a year back +9,7%', () => {
    const c = targetCard({ question: 'q', label: 'l', fmt: galonFmt, value: 1428, target: 1440, pastLabel: 'Selasa lalu, 10 Nov', past: 1351, extra: [{ label: '17 Nov 2025, depot sebanding', value: galonFmt(1302), note: change(1428, 1302) ?? undefined }], source: 's' });
    expect(c.value).toBe('1.428 galon');
    expect(c.comparisons?.[0]?.note).toBe('+5,7%');
    expect(c.comparisons?.[1]).toEqual({ label: '17 Nov 2025, depot sebanding', value: '1.302 galon', note: '+9,7%' });
  });

  it('a depot: 49% dari target Rp0,90 jt, and "turun 49%" against last week (PDF page 9)', () => {
    const c = targetCard({ question: 'q', label: 'l', fmt: omzetFmt, value: 440_000, target: 900_000, showPct: true, pastLabel: 'Selasa lalu, 10 Nov', past: 862_745, extra: [{ label: 'Median depot sebanding', value: omzetFmt(980_000), note: '9 depot' }], source: 's' });
    expect(c.value).toBe('Rp0,44 jt');
    expect(c.target).toBe('49% dari target Rp0,90 jt');
    expect(c.comparisons?.[0]).toMatchObject({ value: 'Rp0,86 jt', note: 'turun 49%' });
    expect(c.comparisons?.[1]).toEqual({ label: 'Median depot sebanding', value: 'Rp0,98 jt', note: '9 depot' });
  });

  it('writes no target and no bullet when there is none, and "belum terbaca" for a week not read', () => {
    const c = targetCard({ question: 'q', label: 'l', fmt: omzetFmt, value: 1_000_000, target: null, partialTarget: 'Target belum tersedia', pastLabel: 'Selasa lalu, 10 Nov', past: null, source: 's' });
    expect(c.target).toBe('Target belum tersedia');
    expect(c.bullet).toBeUndefined();
    expect(c.comparisons).toEqual([{ label: 'Selasa lalu, 10 Nov', value: 'belum terbaca', note: undefined }]);
    expect(c.trend).toBeUndefined();
  });
});

describe('cashCard', () => {
  it('shows Rp5,97 jt of Rp6,12 jt tercatat, Selisih Rp150.000 at 1 depot, and the unexplained chip', () => {
    const c = cashCard({ question: 'q', label: 'l', cash: { recorded: 6_120_000, shortfall: 150_000 }, shortDepots: 1, explained: true, trend: [0, 0, 150_000], source: 's' });
    expect(c.value).toBe('Rp5,97 jt');
    expect(c.target).toBe('Target Rp6,12 jt tercatat');
    expect(c.comparisons).toEqual([{ label: 'Selisih', value: 'Rp150.000', note: '1 depot' }]);
    expect(c.badge).toEqual({ kind: 'failed', text: 'Ada selisih, belum dijelaskan' });
  });

  it('a depot with nothing short: Rp288.000 tercatat, Rp0 selisih, Lengkap', () => {
    const c = cashCard({ question: 'q', label: 'l', cash: { recorded: 288_000, shortfall: 0 }, explained: false, source: 's' });
    expect(c.value).toBe('Rp288.000');
    expect(c.target).toBe('Target Rp288.000 tercatat');
    expect(c.comparisons?.[0]).toMatchObject({ value: 'Rp0' });
    expect(c.badge).toEqual({ kind: 'complete', text: 'Lengkap' });
  });

  it('never says Lengkap for a shortfall: a neutral "Ada selisih" when no flag explains it', () => {
    expect(cashCard({ question: 'q', label: 'l', cash: { recorded: 100, shortfall: 10 }, explained: false, source: 's' }).badge).toEqual({ kind: 'attention', text: 'Ada selisih' });
    expect(cashCard({ question: 'q', label: 'l', cash: { recorded: 100, shortfall: 10 }, source: 's' }).badge?.text).toBe('Ada selisih');
    expect(cashCard({ question: 'q', label: 'l', cash: { recorded: 100, shortfall: 0 }, source: 's' }).badge?.text).toBe('Lengkap');
  });
});
