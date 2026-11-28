import { describe, expect, it } from 'vitest';
import { todayHours } from './hours';

// 2026-11-30 is a Monday in WIB; 17:00 UTC on the 29th is already 00:00 Monday in WIB.
const monday = new Date('2026-11-30T03:00:00Z');
const week = { mon: { open: '08:00', close: '17:00', breakStart: '12:00', breakEnd: '13:00' }, tue: { open: '9:00', close: '17:00' } };

describe('todayHours', () => {
  it('reads today in WIB, with the midday break', () => {
    expect(todayHours(week, [], monday)).toEqual({ hours: '08:00-17:00 (istirahat 12:00-13:00)', holiday: null });
    expect(todayHours(week, [], new Date('2026-11-29T17:00:00Z')).hours).toBe('08:00-17:00 (istirahat 12:00-13:00)');
    expect(todayHours(week, [], new Date('2026-12-01T03:00:00Z')).hours).toBe('09:00-17:00');
  });
  it('says tutup for a day with no entry and for a holiday, with the holiday note', () => {
    expect(todayHours(week, [], new Date('2026-12-02T03:00:00Z'))).toEqual({ hours: 'tutup', holiday: null });
    expect(todayHours(week, [{ date: '2026-11-30', label: 'Cuti bersama' }], monday)).toEqual({ hours: 'tutup', holiday: 'Cuti bersama' });
    expect(todayHours(week, [{ date: '2026-11-30' }], monday).holiday).toBe('libur');
    expect(todayHours(week, [{ date: '2026-12-25' }], monday).holiday).toBeNull();
  });
  it('says nothing (lihat di aplikasi) when the shape cannot be read or was never configured', () => {
    for (const hours of [undefined, null, {}, [], 'x', 5]) expect(todayHours(hours, undefined, monday).hours).toBeNull();
    expect(todayHours({ mon: { open: 'pagi', close: '17:00' } }, [], monday).hours).toBeNull();
    expect(todayHours({ mon: 'buka' }, [], monday).hours).toBe('tutup');
  });
  it('ignores a break that is not a range', () => {
    expect(todayHours({ mon: { open: '08:00', close: '17:00', breakStart: '13:00', breakEnd: '12:00' } }, [], monday).hours).toBe('08:00-17:00');
  });
});
