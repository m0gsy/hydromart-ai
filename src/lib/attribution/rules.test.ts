import { afterEach, describe, expect, it, vi } from 'vitest';

import { attributionOn, campaignCodeError, codeFromName, kodeFromText, newRefCode, parseTracking, perUnit, refOf, REF_ALPHABET, tagOf } from './rules';

afterEach(() => vi.unstubAllEnvs());

describe('the switch', () => {
  it('is off when blank and on for true or 1', () => {
    vi.stubEnv('ATTRIBUTION_ENABLED', '');
    expect(attributionOn()).toBe(false);
    for (const v of ['true', '1', ' TRUE ']) {
      vi.stubEnv('ATTRIBUTION_ENABLED', v);
      expect(attributionOn()).toBe(true);
    }
    vi.stubEnv('ATTRIBUTION_ENABLED', 'yes');
    expect(attributionOn()).toBe(false);
  });
});

describe('tracking tags', () => {
  it('lower-cases a good tag and drops a bad one without an error', () => {
    expect(tagOf(' IG-Nov.26 ')).toBe('ig-nov.26');
    for (const bad of ['', 'a b', '-x', 'x'.repeat(65), 'a/b', 12, null, undefined]) expect(tagOf(bad)).toBeNull();
  });
  it('parseTracking keeps the good fields and nulls the rest', () => {
    expect(parseTracking({ utmCampaign: 'Promo1', utmContent: 'bad tag', ref: ' REF-ab2 cde ' })).toEqual({ utmCampaign: 'promo1', utmContent: null, ref: 'ab2cde' });
    expect(parseTracking({})).toEqual({ utmCampaign: null, utmContent: null, ref: null });
  });
});

describe('referral codes', () => {
  it('reads a code forgivingly: case, spaces, optional ref-', () => {
    expect(refOf('REF-AB2CDE')).toBe('ab2cde');
    expect(refOf(' ab2 cde ')).toBe('ab2cde');
    expect(refOf('ab2cde')).toBe('ab2cde');
  });
  it('refuses look-alikes, wrong lengths and other types', () => {
    for (const bad of ['ab2cd0', 'ab2cdi', 'ab2cdl', 'ab2cdo', 'ab2cd1', 'ab2cd', 'ab2cdefg', '', null, 7]) expect(refOf(bad), String(bad)).toBeNull();
  });
  it('generates six characters of the alphabet, with no look-alikes', () => {
    for (let i = 0; i < 200; i += 1) {
      const c = newRefCode();
      expect(c).toHaveLength(6);
      for (const ch of c) expect(REF_ALPHABET).toContain(ch);
    }
    expect(REF_ALPHABET).toHaveLength(31);
  });
});

describe('campaign codes', () => {
  it('accepts a plain code and refuses a bad shape', () => {
    expect(campaignCodeError('meta-nov-26')).toBeNull();
    expect(campaignCodeError('Meta Nov')).toBe('SHAPE');
    expect(campaignCodeError('')).toBe('SHAPE');
  });
  it('refuses the prefixes of referral codes, videos and ad variants', () => {
    for (const code of ['ref-ab2cde', 'v-abc123', 'a-abc123']) expect(campaignCodeError(code)).toBe('RESERVED');
    expect(campaignCodeError('ref-ab')).toBeNull();
    expect(campaignCodeError('a-abc1234')).toBeNull();
  });
  it('makes a code from a name, never a reserved one', () => {
    expect(codeFromName('Iklan Bekasi: November 2026!')).toBe('iklan-bekasi-november-2026');
    expect(codeFromName('!!!')).toBe('kampanye');
    expect(campaignCodeError(codeFromName('REF abc123'))).toBeNull();
  });
});

describe('the Kode line of a WhatsApp message', () => {
  it('takes the tag after Kode:', () => {
    expect(kodeFromText('Halo, saya tertarik jadi calon mitra Hydromart. Kode: Meta-Nov')).toBe('meta-nov');
    expect(kodeFromText('kode:ref-ab2cde')).toBe('ref-ab2cde');
  });
  it('finds nothing in an ordinary message', () => {
    for (const t of ['Halo', 'MULAI', 'STOP', 'kode promo', null, '']) expect(kodeFromText(t)).toBeNull();
  });
});

describe('cost per unit', () => {
  it('divides whole rupiah and says nothing (null) for nothing to divide by', () => {
    expect(perUnit(1_000_000, 4)).toBe(250_000);
    expect(perUnit(100, 3)).toBe(33);
    expect(perUnit(1_000_000, 0)).toBeNull();
    expect(perUnit(null, 5)).toBeNull();
    expect(perUnit(0, 5)).toBe(0);
  });
});
