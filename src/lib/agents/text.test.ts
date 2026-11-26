import { describe, expect, it } from 'vitest';
import { breaksHouseRules } from './text';

describe('the house rules of a playbook', () => {
  it('accepts plain Indonesian that says calon mitra', () => {
    expect(breaksHouseRules('Tinjau selisih kas tiap pagi. Tulis "calon mitra", bukan yang lain.')).toBe(false);
  });
  it.each([`calon ${'inves' + 'tor'}`, `${'Inves' + 'tasi'} baru`, `satu ${String.fromCharCode(0x2014)} dua`, `siap ${String.fromCodePoint(0x1f600)}`])('refuses %j', (text) => {
    expect(breaksHouseRules(text)).toBe(true);
  });
});
