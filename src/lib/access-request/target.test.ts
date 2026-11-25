import { describe, expect, it } from 'vitest';
import { describeTarget, GROUPS, parseTarget, targetParam } from './target';

const A = '3f1e2d4c-8b7a-4f60-9e21-5c4b3a291807';
const B = '11111111-1111-4111-8111-111111111111';
const id = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;

describe('parseTarget', () => {
  it('takes each of the nine groups', () => {
    for (const group of Object.keys(GROUPS)) expect(parseTarget(group)).toEqual({ group, legalEntityIds: [] });
    expect(Object.keys(GROUPS)).toHaveLength(9);
  });

  it('takes 1 to 20 legal entity ids, lower-cased and in order', () => {
    expect(parseTarget(A.toUpperCase())).toEqual({ group: null, legalEntityIds: [A] });
    expect(parseTarget(`${A},${B}`)).toEqual({ group: null, legalEntityIds: [B, A] });
    expect(parseTarget(Array.from({ length: 20 }, (_, i) => id(i)).join(','))?.legalEntityIds).toHaveLength(20);
  });

  it.each([
    undefined,
    '',
    'omzet',
    'toString',
    '__proto__',
    'money,scope',
    `${A},${A}`,
    `${A},`,
    'bukan-uuid',
    ['money', 'scope'],
    Array.from({ length: 21 }, (_, i) => id(i)).join(','),
  ])('does not know %j', (value) => {
    expect(parseTarget(value as string)).toBeNull();
  });

  it('says what it asks for, and gives back the link value', () => {
    expect(describeTarget({ group: 'money', legalEntityIds: [] })).toBe('data keuangan');
    expect(describeTarget({ group: null, legalEntityIds: [A] })).toBe('data satu badan hukum');
    expect(describeTarget({ group: null, legalEntityIds: [B, A] })).toBe('data 2 badan hukum');
    expect(targetParam({ group: null, legalEntityIds: [B, A] })).toBe(`${B},${A}`);
    expect(targetParam({ group: 'hr', legalEntityIds: [] })).toBe('hr');
  });
});
