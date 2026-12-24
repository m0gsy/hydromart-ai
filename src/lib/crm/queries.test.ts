import { describe, expect, it } from 'vitest';
import { FORM_QUEUE_ACCOUNT } from '@/lib/leads/queue';
import { filterWhere, mondayOf, pageOf, searchWhere } from './queries';

describe('mondayOf', () => {
  it.each([
    ['2026-11-30', '2026-11-30'], // a Monday
    ['2026-12-06', '2026-11-30'], // a Sunday
    ['2027-01-01', '2026-12-28'], // across a year end
    ['2028-03-01', '2028-02-28'], // a leap year
  ])('%s is in the week of %s', (day, monday) => expect(mondayOf(day)).toBe(monday));
});

describe('pageOf', () => {
  it('takes a whole number from 1, up to five digits', () => {
    expect([pageOf('1'), pageOf('7'), pageOf('99999')]).toEqual([1, 7, 99999]);
  });
  it.each([undefined, '', '0', '-1', '1.5', 'x', '1e3', '123456', ' 2', '2 '])('falls back to 1 for %j', (raw) => expect(pageOf(raw)).toBe(1));
});

describe('search', () => {
  it('is nothing for an empty text', () => {
    expect(searchWhere('  ')).toBeNull();
    expect(filterWhere({})).toEqual({});
  });
  it('looks a whole phone number up by its E.164 form, however it was typed', () => {
    for (const q of ['0812-3456-7890', '+62 812 3456 7890', '6281234567890']) {
      expect(JSON.stringify(searchWhere(q))).toContain('+6281234567890');
    }
  });
  it('looks a phone fragment up without its 0 or 62, and a name or city by text', () => {
    expect(JSON.stringify(searchWhere('0812 345'))).toContain('"contains":"812345"');
    expect(JSON.stringify(searchWhere('budi'))).toContain('fullName');
    expect(JSON.stringify(searchWhere('budi'))).not.toContain('e164');
  });
  it('filters by the label shown: the manual one first', () => {
    expect(JSON.stringify(filterWhere({ label: 'HOT' }))).toContain('scoreLabelOverride');
  });
});

describe('the antrean filter (AI-14)', () => {
  it('is every lead still NEW and held by the queue, whichever door it came in through', () => {
    expect(filterWhere({ antrean: true })).toEqual({ AND: [{ picAccountId: FORM_QUEUE_ACCOUNT, stage: 'NEW' }] });
    expect(filterWhere({ antrean: false })).toEqual({});
  });
});
