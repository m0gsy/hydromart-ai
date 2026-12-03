import { describe, expect, it } from 'vitest';

import { KT_CHIPS, KT_NOT_ENOUGH, kepalaTimRouted, ktFacts, ktGate, planKepalaTim } from './kepala-tim';

const input = { decisions: 3, check: { n: 2, names: ['Iklan', 'Konten'] }, leads: 7, costYesterdayIdr: 310_000 };

describe('the plan: which question, or the refusal', () => {
  it('maps each of the four questions to its intent, from the chip words or free ones', () => {
    for (const [text, key] of [
      ['Berapa hal yang menunggu keputusan saya?', 'keputusan'],
      ['Agen mana yang perlu dicek?', 'agen'],
      ['Berapa lead baru kemarin?', 'lead'],
      ['berapa biaya tim agen kemarin', 'biaya'],
    ] as const) expect(planKepalaTim(text), text).toEqual({ kind: 'ask', key });
  });
  it('says "Data belum cukup" to what the numbers cannot answer (the PDF\'s own example), never a guess', () => {
    expect(planKepalaTim(KT_CHIPS.find((c) => c.key === 'mitra')!.text)).toEqual({ kind: 'refuse', text: KT_NOT_ENOUGH });
    expect(planKepalaTim('Ceritakan sesuatu')).toEqual({ kind: 'refuse', text: KT_NOT_ENOUGH });
    expect(KT_NOT_ENOUGH).toContain('Kepala Tim tidak menebak angka.');
  });
  it('refuses to write or to judge people, before anything is read', () => {
    expect(planKepalaTim('Tolong nyalakan agen Iklan')).toMatchObject({ kind: 'refuse', text: expect.stringContaining('hanya membaca') });
    expect(planKepalaTim('Setujui semua keputusan')).toMatchObject({ kind: 'refuse' });
    expect(planKepalaTim('Siapa yang paling malas?')).toMatchObject({ kind: 'refuse', text: expect.stringContaining('tidak menilai') });
  });
});

describe('the facts', () => {
  it('writes the sentence itself and hands the model the number as a placeholder', () => {
    expect(ktFacts('biaya', input)).toMatchObject({ text: 'Biaya tim agen kemarin Rp310.000.', slots: { biaya_kemarin: { value: 310_000, kind: 'rupiah' } }, lines: ['Biaya tim agen kemarin: {{biaya_kemarin}}.'] });
    expect(ktFacts('agen', input)?.text).toBe('2 agen perlu dicek: Iklan, Konten.');
    expect(ktFacts('agen', { ...input, check: { n: 0, names: [] } })?.text).toBe('Semua agen bekerja normal.');
    expect(ktFacts('keputusan', { ...input, decisions: 0 })?.text).toBe('Tidak ada hal yang menunggu keputusan Anda.');
  });
  it('has no fact for a figure that could not be read, so it is "Data belum cukup" and not a 0', () => {
    expect(ktFacts('lead', { ...input, leads: null })).toBeNull();
    expect(ktFacts('biaya', { ...input, costYesterdayIdr: null })).toBeNull();
    expect(ktFacts('keputusan', { ...input, decisions: null })).toBeNull();
    expect(ktFacts('agen', { ...input, check: null })).toBeNull();
  });
});

describe('the gate: closed until routed, and then until it has a cap with room', () => {
  const routed = { LLM_ROUTES: 'ask=anthropic:x,assistant:kepala-tim=anthropic:x' };
  it('needs LLM_ROUTES to name assistant:kepala-tim itself (the * fallback does not serve it)', () => {
    expect(kepalaTimRouted(routed)).toBe(true);
    expect(kepalaTimRouted({ LLM_ROUTES: '*=anthropic:x' })).toBe(false);
    expect(kepalaTimRouted({ LLM_ROUTES: 'assistant:supervisor=anthropic:x' })).toBe(false);
    expect(kepalaTimRouted({})).toBe(false);
  });
  it('is OFF, then NO_CAP without a cap row or with it used up, then READY', () => {
    expect(ktGate({}, { exists: true, used: false })).toBe('OFF');
    expect(ktGate(routed, { exists: false, used: false })).toBe('NO_CAP');
    expect(ktGate(routed, { exists: true, used: true })).toBe('NO_CAP');
    expect(ktGate(routed, { exists: true, used: false })).toBe('READY');
  });
});
