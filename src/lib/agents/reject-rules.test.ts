import { describe, expect, it } from 'vitest';

import { RULE_TEXT } from '@/lib/content/labels';

import { MIN_REJECTIONS, RULE_FIX, rejectStats } from './reject-rules';
import { withRule } from './proposals';
import { breaksHouseRules } from './text';

const NOW = new Date('2026-11-18T03:00:00Z');
const rows = (rules: (string | null)[]) => rules.map((rejectRule) => ({ rejectRule }));
const db = (konten: (string | null)[], iklan: (string | null)[] = []) => ({ contentItem: { findMany: async () => rows(konten) }, adVariant: { findMany: async () => rows(iklan) } }) as never;

describe('the rule sentences', () => {
  it('has one for every reject rule code, in words that pass the house rules', () => {
    // Every code of the reject list, and `frequency` (the Tindak Lanjut agent's, not built yet), which no rejection can name.
    expect(Object.keys(RULE_FIX).sort()).toEqual([...Object.keys(RULE_TEXT), 'frequency'].sort());
    for (const [code, text] of Object.entries(RULE_FIX)) {
      expect(breaksHouseRules(text), code).toBe(false);
      expect(text.length, code).toBeLessThan(120);
    }
  });
  it('appends the rule to the playbook in force, or stands alone when there is none', () => {
    expect(withRule('Aturan lama.\n', 'wording')).toBe(`Aturan lama.\n${RULE_FIX.wording}`);
    expect(withRule(null, 'wording')).toBe(RULE_FIX.wording);
  });
});

describe('rejectStats', () => {
  it('names the rule seen most, with how many rejections there were in all', async () => {
    expect(await rejectStats(db(['numbers', 'wording', 'numbers', null, 'numbers']), 'konten', NOW)).toEqual({ rule: 'numbers', n: 3, of: 5, from: '2026-10-19', to: '2026-11-17' });
    expect(await rejectStats(db([], ['limits', 'limits']), 'iklan', NOW)).toMatchObject({ rule: 'limits', n: 2, of: 2 });
  });
  it('breaks a tie by the code, ignores a code with no sentence, and is null without a rule or for any other agent', async () => {
    expect((await rejectStats(db(['wording', 'numbers']), 'konten', NOW))?.rule).toBe('numbers');
    expect(await rejectStats(db(['nonsense', 'nonsense', null]), 'konten', NOW)).toBeNull();
    expect(await rejectStats(db(['numbers', 'numbers', 'numbers']), 'penerima-lead', NOW)).toBeNull();
    expect(MIN_REJECTIONS).toBe(3);
  });
});
