import { describe, expect, it } from 'vitest';

import { focusDepot, INTENTS, intentsOf, planQuestion } from './plan';
import { ASSISTANT_IDS } from './registry';

describe('planQuestion', () => {
  it('maps every suggested question (a chip) to its own intent', () => {
    for (const intent of INTENTS) expect(planQuestion(intent.assistant, { chip: intent.key })?.key).toBe(intent.key);
  });

  it('routes each suggested question typed out to the same intent', () => {
    for (const intent of INTENTS) expect(planQuestion(intent.assistant, { text: intent.question })?.key, intent.question).toBe(intent.key);
  });

  it('knows no chip of another assistant, and no question it cannot place', () => {
    expect(planQuestion('sdm', { chip: 'cash-cod' })).toBeNull();
    expect(planQuestion('keuangan', { text: 'Siapa presiden pertama Indonesia?' })).toBeNull();
    expect(planQuestion('keuangan', { text: '   ' })).toBeNull();
  });

  it('does not answer another role metric: Keuangan has no attendance', () => {
    expect(planQuestion('keuangan', { text: 'Berapa tingkat kehadiran karyawan?' })).toBeNull();
  });

  it('keeps intent keys in the shape the answer trail takes, unique per assistant', () => {
    for (const id of ASSISTANT_IDS) {
      const keys = intentsOf(id).map((i) => i.key);
      expect(new Set(keys).size).toBe(keys.length);
      for (const k of keys) expect(k).toMatch(/^[a-z][a-z0-9-]{0,39}$/);
    }
  });
});

describe('focusDepot', () => {
  const readable = [{ depotId: '11111111-1111-4111-8111-111111111111' }];
  it('takes a depot the reader may read, in any letter case', () => {
    expect(focusDepot('11111111-1111-4111-8111-111111111111'.toUpperCase(), readable)).toBe('11111111-1111-4111-8111-111111111111');
  });
  it('ignores, without a word, one outside the scope or not an id', () => {
    expect(focusDepot('22222222-2222-4222-8222-222222222222', readable)).toBeNull();
    expect(focusDepot('depot-galaxy', readable)).toBeNull();
    expect(focusDepot(undefined, readable)).toBeNull();
  });
});
