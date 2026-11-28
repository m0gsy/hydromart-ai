import { describe, expect, it } from 'vitest';

import { ERROR } from '../cs-rules';
import { CATEGORIES, entityRefusal, isSalesTab, SALES_DONE, SALES_ERROR, slaLevel } from './inbox-rules';

const A = '3f1e2d4c-8b7a-4f60-9e21-5c4b3a291807';
const B = '4a2e3d5c-9c8b-4e71-8f32-6d5c4b3a2918';

describe('the Sales SLA chip', () => {
  it('is green under 30 working minutes, yellow from 30, red from 120', () => {
    expect([0, 29, 30, 119, 120, 600].map(slaLevel)).toEqual(['GREEN', 'GREEN', 'YELLOW', 'YELLOW', 'RED', 'RED']);
  });
});

describe('the tabs', () => {
  it('knows Antrean, Saya and Semua and nothing else', () => {
    expect(['antrean', 'saya', 'semua'].every(isSalesTab)).toBe(true);
    expect(['menunggu', 'selesai', '', null, 1].some(isSalesTab)).toBe(false);
  });
});

describe('the caps per line', () => {
  it('gives Sales a marketing cap and number 2 none', () => {
    expect(CATEGORIES.SALES).toContain('MARKETING');
    expect(CATEGORIES.CS).toEqual(['SERVICE', 'UTILITY']);
  });
});

describe('the result texts', () => {
  it('words the two codes that name the number for number 3 and keeps every other text of number 2', () => {
    expect(SALES_ERROR.NOT_READY).toContain('nomor 3');
    expect(SALES_ERROR.OFF).toContain('nomor 3');
    expect(ERROR.NOT_READY).toContain('nomor 2');
    expect(SALES_ERROR.WINDOW_CLOSED).toBe(ERROR.WINDOW_CLOSED);
    expect(Object.keys(SALES_DONE).length).toBeGreaterThan(10);
  });
});

describe('why number 3 refuses its entity', () => {
  it('names an entity equal to number 2, and one that differs from the lead form', () => {
    expect(entityRefusal({ WA3_LEGAL_ENTITY_ID: A, WA2_LEGAL_ENTITY_ID: A })).toContain('sama dengan badan hukum nomor 2');
    expect(entityRefusal({ WA3_LEGAL_ENTITY_ID: A, WA2_LEGAL_ENTITY_ID: B, LEAD_FORM_LEGAL_ENTITY_ID: B })).toContain('LEAD_FORM_LEGAL_ENTITY_ID');
  });
  it('says nothing when the entity is fine or not set', () => {
    expect(entityRefusal({ WA3_LEGAL_ENTITY_ID: A, WA2_LEGAL_ENTITY_ID: B, LEAD_FORM_LEGAL_ENTITY_ID: A })).toBeNull();
    expect(entityRefusal({})).toBeNull();
  });
});
