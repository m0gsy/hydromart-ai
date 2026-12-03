import { describe, expect, it } from 'vitest';

import { approvalOf, countOf, isNearCap, isOftenRejected, movement, rateOf, snapshotDay, trendOf, windows, type Decision, type Result } from './angka';
import { mainRejectRule, approvalCell, approvalKpi, approvalNote, trendSentence, windowText } from './angka-text';

const NOW = new Date('2026-11-18T02:30:00Z'); // 09.30 WIB, 18 Nov 2026
const d = (day: string, result: Result, agentId = 'konten'): Decision => ({ agentId, at: new Date(`${day}T05:00:00Z`), result });
const many = (n: number, day: string, result: Result, agentId = 'konten') => Array.from({ length: n }, () => d(day, result, agentId));

describe('the approval rate', () => {
  it('is approved over approved, rejected and revisi, a whole percent', () => {
    expect(rateOf({ approved: 16, rejected: 6, revisi: 3 })).toBe(64);
    expect(rateOf({ approved: 15, rejected: 2, revisi: 0 })).toBe(88);
    expect(rateOf({ approved: 17, rejected: 0, revisi: 0 })).toBe(100);
  });
  it('is not there under 5 decisions, and is there at exactly 5', () => {
    expect(rateOf({ approved: 2, rejected: 1, revisi: 1 })).toBeNull();
    expect(rateOf({ approved: 0, rejected: 0, revisi: 0 })).toBeNull();
    expect(rateOf({ approved: 3, rejected: 1, revisi: 1 })).toBe(60);
  });
});

describe('the windows: 30 complete days before today', () => {
  it('are 19 Okt to 17 Nov on 18 Nov, and the 30 before', () => {
    expect(windows(NOW)).toEqual({ current: { from: '2026-10-19', to: '2026-11-17' }, before: { from: '2026-09-19', to: '2026-10-18' } });
    expect(windowText(NOW)).toBe('19 Okt s.d. 17 Nov');
    expect(snapshotDay(NOW)).toBe('2026-11-17');
  });
  it('count a decision by its WIB day: 23.59 WIB on the 17th is the 17th, 00.30 WIB on the 18th (today) is not counted', () => {
    const today: Decision = { agentId: 'konten', at: new Date('2026-11-17T17:30:00Z'), result: 'approved' }; // 18 Nov 00.30 WIB
    const edge: Decision = { agentId: 'konten', at: new Date('2026-11-17T16:59:00Z'), result: 'approved' }; // 17 Nov 23.59 WIB
    expect(approvalOf([today], NOW).counts.approved).toBe(0);
    expect(approvalOf([edge], NOW).counts.approved).toBe(1);
  });
  it('give the figure, the one before it, and one agent apart from the team', () => {
    const rows = [...many(16, '2026-11-10', 'approved'), ...many(9, '2026-11-11', 'rejected'), ...many(10, '2026-10-01', 'approved'), ...many(4, '2026-10-02', 'rejected'), ...many(10, '2026-11-10', 'approved', 'iklan')];
    const k = approvalOf(rows, NOW, 'konten');
    expect(k.percent).toBe(64);
    expect(k.before).toBe(71);
    expect(approvalOf(rows, NOW).percent).toBe(Math.round((26 / 35) * 100));
    expect(approvalOf(rows, NOW, 'nobody').percent).toBeNull();
  });
  it('count a revisi as not approved', () => {
    const c = countOf([d('2026-11-10', 'approved'), d('2026-11-10', 'revisi'), d('2026-11-10', 'rejected')]);
    expect(c).toEqual({ approved: 1, rejected: 1, revisi: 1 });
  });
});

describe('the movement against the 30 days before', () => {
  it('says up, down, the same, or nothing', () => {
    expect(movement(87, 82)).toBe('Naik 5 poin dari 30 hari sebelumnya');
    expect(movement(64, 71)).toBe('Turun 7 poin dari 30 hari sebelumnya');
    expect(movement(70, 70)).toBe('Sama dengan 30 hari sebelumnya');
    expect(movement(70, null)).toBeNull();
    expect(movement(null, 70)).toBeNull();
  });
});

describe('the rules', () => {
  it('"Sering ditolak" is under 70, not at 70, never without a rate', () => {
    expect(isOftenRejected(69)).toBe(true);
    expect(isOftenRejected(70)).toBe(false);
    expect(isOftenRejected(null)).toBe(false);
  });
  it('"Hampir habis" is from 85 % of the cap', () => {
    expect(isNearCap(84)).toBe(false);
    expect(isNearCap(85)).toBe(true);
    expect(isNearCap(null)).toBe(false);
  });
});

describe('the weekly trend', () => {
  const week = (monday: string, ok: number, no: number) => [...many(ok, monday, 'approved'), ...many(no, monday, 'rejected')];
  it('gives the weeks that exist and says "Data belum cukup" under six', () => {
    const t = trendOf([...week('2026-11-04', 5, 4), ...week('2026-11-11', 6, 3), ...week('2026-11-16', 5, 2)], NOW, 'konten');
    expect(t.enough).toBe(false);
    expect(t.verdict).toBeNull();
    expect(t.weeks.map((w) => [w.monday, w.percent])).toEqual([['2026-11-02', 56], ['2026-11-09', 67], ['2026-11-16', 71]]);
    expect(trendSentence(t)).toBe('Baru 3 minggu ditinjau: 56%, 67%, 71%. Tren dihitung setelah 6 minggu.');
  });
  it('with six weeks of data gives a verdict', () => {
    const days = ['2026-10-14', '2026-10-21', '2026-10-28', '2026-11-04', '2026-11-11', '2026-11-16'];
    const up = trendOf(days.flatMap((day, i) => week(day, 4 + i, 6 - i)), NOW, 'konten');
    expect(up.enough).toBe(true);
    expect(up.verdict).toBe('naik');
    expect(trendSentence(up)).toMatch(/^Dari 40% ke 90% dalam 6 minggu: /);
    const flat = trendOf(days.flatMap((day) => week(day, 5, 5)), NOW, 'konten');
    expect(flat.verdict).toBe('datar');
  });
  it('ignores another agent, today, and a week more than six back', () => {
    const t = trendOf([...week('2026-09-01', 5, 5), ...week('2026-11-18', 9, 0), ...many(5, '2026-11-10', 'approved', 'iklan')], NOW, 'konten');
    expect(t.weeks).toEqual([]);
    expect(trendSentence(t)).toContain('Belum ada minggu');
  });
});

describe('the words of the list and the cards', () => {
  const ap = (approved: number, rejected: number, before: number | null = null) => ({ counts: { approved, rejected, revisi: 0 }, percent: rateOf({ approved, rejected, revisi: 0 }), before });
  it('the cell: figure and counts, or why there is none', () => {
    expect(approvalCell(ap(15, 2), { built: true, off: false })).toEqual({ value: '88%', lines: ['15 dari 17 hasil'], often: false });
    expect(approvalCell(ap(14, 10), { built: true, off: false })).toMatchObject({ value: '58%', often: true });
    expect(approvalCell(ap(1, 2), { built: true, off: false })).toEqual({ value: null, lines: ['Data belum cukup', '3 hasil ditinjau'], often: false });
    expect(approvalCell(ap(0, 0), { built: true, off: false }).lines).toEqual(['Data belum cukup', 'belum ada hasil ditinjau']);
    expect(approvalCell(ap(5, 5), { built: true, off: true }).lines).toEqual(['Tidak berlaku, agen mati']);
    expect(approvalCell(null, { built: true, off: false }).lines[0]).toContain('bukan nol');
  });
  it('the KPI and the note', () => {
    expect(approvalKpi(ap(197, 30, 82))).toEqual({ value: '87%', lines: ['197 dari 227 hasil', 'Naik 5 poin dari 30 hari sebelumnya'] });
    expect(approvalKpi(null).value).toBe('Belum terbaca');
    expect(approvalNote(ap(16, 9, 71), ap(197, 30))).toBe('Target 85%. 30 hari sebelumnya 71%. Rata-rata tim 87%.');
    expect(approvalNote(ap(16, 9), null)).toBe('Target 85%.');
  });
});

describe('the rule behind most rejections', () => {
  it('is a rule that covers more than half of them, else none', () => {
    expect(mainRejectRule(['claims', 'claims', 'claims', 'wording', null], 5)).toBe('claims');
    expect(mainRejectRule(['claims', 'claims', 'wording', null], 4)).toBeNull(); // exactly half is not more than half
    expect(mainRejectRule([null, null, 'claims'], 3)).toBeNull();
    expect(mainRejectRule([], 0)).toBeNull();
  });
});
