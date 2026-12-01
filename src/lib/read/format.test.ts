import { describe, expect, it } from 'vitest';

import { addDays, change, count, dayLabel, hariSingkat, lastSettledMonth, longDate, monthBounds, monthLabel, percent, persen, persenKata, rupiah, rupiahJt, rupiahKira, span, tanggalHeader, waktuPendek, wibClock, wibDate } from './format';

describe('numbers the way the design writes them', () => {
  it('shortens rupiah', () => {
    expect(rupiah(9_430_000)).toBe('Rp9,43 jt');
    expect(rupiah(460_000)).toBe('Rp460.000');
    expect(rupiah(1_200_000_000)).toBe('Rp1,20 M');
    expect(rupiah(0)).toBe('Rp0');
    expect(rupiah(-150_000)).toBe('-Rp150.000');
  });
  it('counts with a point for thousands', () => {
    expect(count(1428, 'galon')).toBe('1.428 galon');
    expect(percent(98.6)).toBe('99%');
  });
  it('changes with one decimal and a sign, never dividing by zero', () => {
    expect(change(8.92, 8.4)).toBe('+6,2%');
    expect(change(371, 386)).toBe('−3,9%');
    expect(change(5, 0)).toBeNull();
    expect(change(5, 5)).toBe('0,0%');
  });
  it('writes rupiah in millions, kira-kira and signed', () => {
    expect(rupiah(940_000)).toBe('Rp940.000');
    expect(rupiah(8_400_000)).toBe('Rp8,40 jt');
    expect(rupiahJt(440_000)).toBe('Rp0,44 jt');
    expect(rupiahJt(900_000)).toBe('Rp0,90 jt');
    expect(rupiahJt(110_000)).toBe('Rp0,11 jt');
    expect(rupiahJt(9_430_000)).toBe('Rp9,43 jt');
    expect(rupiahKira(1_800_000)).toBe('Rp1,8 jt');
    expect(rupiahKira(12_400_000)).toBe('Rp12,4 jt');
    expect(rupiahKira(1_900_000, true)).toBe('+Rp1,9 jt');
    expect(rupiahKira(-2_400_000, true)).toBe('−Rp2,4 jt');
    expect(rupiahKira(150_000)).toBe('Rp150.000');
  });
  it('writes a fraction as a signed percent and as words', () => {
    expect(persen(0.057)).toBe('+5,7%');
    expect(persen(0.04)).toBe('+4,0%');
    expect(persen(-0.057)).toBe('−5,7%');
    expect(persenKata(-0.49)).toBe('turun 49%');
    expect(persenKata(0.057)).toBe('naik 5,7%');
  });
  it('says how long ago', () => {
    expect(span(35 * 60_000)).toBe('35 menit');
    expect(span(3 * 3_600_000)).toBe('3 jam');
  });
});

describe('WIB days', () => {
  it('reads a day and a clock in Asia/Jakarta', () => {
    // 17:30 UTC on the 17th is already the 18th at 00.30 in Jakarta.
    expect(wibDate(Date.parse('2026-11-17T17:30:00Z'))).toBe('2026-11-18');
    expect(wibDate(Date.parse('2026-11-17T16:59:00Z'))).toBe('2026-11-17');
    expect(wibClock(Date.parse('2026-11-18T02:30:00Z'))).toBe('09.30 WIB');
  });
  it('names days and months in Indonesian', () => {
    expect(dayLabel('2026-11-17')).toBe('Selasa 17 Nov');
    expect(longDate('2026-11-18')).toBe('Rabu, 18 November 2026');
    expect(monthLabel('2026-10-15')).toBe('Oktober 2026');
  });
  it('walks across months and years', () => {
    expect(addDays('2026-11-17', -28)).toBe('2026-10-20');
    expect(addDays('2026-01-02', -7)).toBe('2025-12-26');
    expect(monthBounds('2026-02-10')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(monthBounds('2026-12-10')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
  });
  it('settles a month from the 8th of the next one', () => {
    expect(lastSettledMonth('2026-11-25')).toBe('2026-10-01');
    expect(lastSettledMonth('2026-11-08')).toBe('2026-10-01');
    expect(lastSettledMonth('2026-11-07')).toBe('2026-09-01');
    expect(lastSettledMonth('2026-01-03')).toBe('2025-11-01');
  });
});

describe('short WIB dates', () => {
  it('writes the design examples', () => {
    expect(waktuPendek(Date.parse('2026-11-18T00:55:00Z'))).toBe('18 Nov 07.55 WIB');
    expect(waktuPendek(Date.parse('2026-11-19T03:00:00Z'), true)).toBe('Kam 19 Nov 10.00');
    expect(tanggalHeader(Date.parse('2026-11-18T02:30:00Z'))).toBe('Rabu, 18 Nov 2026');
    expect(hariSingkat(Date.parse('2026-11-17T05:00:00Z'))).toBe('Sel 17 Nov');
  });
});

describe('a value that rounds to zero carries no sign', () => {
  it('prints no minus or plus for a rounded zero', () => {
    expect(persen(-0.0004)).toBe('0,0%');
    expect(persen(0.0004)).toBe('0,0%');
    expect(change(99_999, 100_000)).toBe('0,0%');
    expect(rupiahJt(-1_000)).toBe('Rp0,00 jt');
    expect(rupiahKira(-0.4, true)).toBe('Rp0');
    expect(rupiahKira(-2_400_000, true)).toBe('−Rp2,4 jt');
    expect(persen(-0.057)).toBe('−5,7%');
  });
});
