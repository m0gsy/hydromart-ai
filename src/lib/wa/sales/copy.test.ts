import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { CAPITAL } from '@/lib/crm/labels';
import { CAPITAL_ROWS, LOCATION_BUTTONS, SALES_CONSENT_VERSION, SALES_COPY, START_ROWS } from './copy';
import { prompt, type Step } from './flow';
import { WA3_TEMPLATES } from './templates';

describe('the copy the owner reads', () => {
  it('is exactly this (a change here is a change to what calon mitra read)', () => {
    expect({ SALES_COPY, CAPITAL_ROWS, LOCATION_BUTTONS, START_ROWS, SALES_CONSENT_VERSION }).toMatchSnapshot();
  });
  it('has no emoji and no price talk', () => {
    const all = JSON.stringify([SALES_COPY, CAPITAL_ROWS, LOCATION_BUTTONS, START_ROWS]);
    expect(all).not.toMatch(/\p{Extended_Pictographic}/u);
    expect(all).not.toMatch(/gratis|diskon|pasti untung/i);
  });
  it('says "calon mitra" and promises nothing outside working hours', () => {
    expect(SALES_COPY.greeting).toContain('calon mitra');
    expect(SALES_COPY.doneOutside).toContain('jam kerja');
  });
  it('keeps every rendered prompt inside Meta limits (button 20, row 24, body 1024)', () => {
    for (const step of ['GREET', 'CAPITAL', 'LOCATION', 'START', 'MARKETING'] as Step[]) {
      const out = prompt(step);
      if (out.kind !== 'INTERACTIVE') throw new Error(step);
      const i = out.interactive;
      expect(i.text.length).toBeLessThanOrEqual(1024);
      if (i.type === 'location') throw new Error(step);
      for (const t of i.type === 'buttons' ? i.buttons.map((b) => b.title) : [i.button]) expect(t.length).toBeLessThanOrEqual(20);
      if (i.type === 'list') for (const r of i.rows) expect(r.title.length).toBeLessThanOrEqual(24);
    }
  });
  it('maps every capital row to a stored value (the words may be shorter than the CRM label, the value is the enum)', () => {
    expect(Object.keys(CAPITAL_ROWS).sort()).toEqual(Object.keys(CAPITAL).filter((k) => k !== 'UNKNOWN').sort());
  });
});

describe('the consent text', () => {
  it('is pinned to its version: change the words, bump the version, then update this hash', () => {
    expect(createHash('sha256').update(SALES_COPY.greeting).digest('hex')).toBe('9eec228b19d440e359ff22a8312208d2bf7235c6daa7804c47574641ed72723d');
    expect(SALES_CONSENT_VERSION).toBe('2026-11-28');
  });
  it('tells the person what is kept, why, and how to take it back', () => {
    expect(SALES_COPY.greeting).toMatch(/menyimpan/);
    expect(SALES_COPY.greeting).toMatch(/Kebijakan Privasi/);
    expect(SALES_COPY.greeting).toMatch(/STOP/);
  });
});

describe('the templates of number 3', () => {
  it('never state a figure: the only digits in a body are inside {{n}}', () => {
    for (const t of Object.values(WA3_TEMPLATES)) expect(t.text.replace(/\{\{\d\}\}/g, '')).not.toMatch(/\d/);
  });
});
