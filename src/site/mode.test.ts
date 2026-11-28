import { describe, expect, it } from 'vitest';

import { basePath, siteIndexable, siteMode, siteUrl } from './mode';

describe('siteMode', () => {
  it('is OFF unless SITE_MODE is exactly preview or live', () => {
    for (const v of [undefined, '', 'on', 'LIVE', 'true', ' live']) expect(siteMode({ SITE_MODE: v })).toBe('off');
    expect(siteMode({ SITE_MODE: 'preview' })).toBe('preview');
    expect(siteMode({ SITE_MODE: 'live' })).toBe('live');
  });

  it('is indexable only live with SITE_INDEXABLE=1', () => {
    expect(siteIndexable({ SITE_MODE: 'live', SITE_INDEXABLE: '1' })).toBe(true);
    expect(siteIndexable({ SITE_MODE: 'live' })).toBe(false);
    expect(siteIndexable({ SITE_MODE: 'preview', SITE_INDEXABLE: '1' })).toBe(false);
    expect(siteIndexable({ SITE_INDEXABLE: '1' })).toBe(false);
  });

  it('puts the preview under /situs and the site host at the root', () => {
    expect(basePath('preview')).toBe('/situs');
    expect(basePath('live')).toBe('');
  });

  it('takes the public origin from SITE_URL only when it is a web address', () => {
    expect(siteUrl({ SITE_URL: 'https://hydromart.id/' })).toBe('https://hydromart.id');
    expect(siteUrl({ SITE_URL: 'javascript:alert(1)' })).toBeNull();
    expect(siteUrl({ SITE_URL: 'bukan alamat' })).toBeNull();
    expect(siteUrl({})).toBeNull();
  });
});
