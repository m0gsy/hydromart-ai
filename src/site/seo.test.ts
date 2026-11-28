import { describe, expect, it } from 'vitest';

import { robotsTxt, sitemapXml } from './seo';

describe('robots.txt', () => {
  it('lets search engines in only when indexable and the origin is known', () => {
    expect(robotsTxt(true, 'https://hydromart.id')).toBe('User-agent: *\nAllow: /\nSitemap: https://hydromart.id/sitemap.xml\n');
    expect(robotsTxt(false, 'https://hydromart.id')).toBe('User-agent: *\nDisallow: /\n');
    expect(robotsTxt(true, null)).toBe('User-agent: *\nDisallow: /\n');
  });
});

describe('sitemap.xml', () => {
  it('lists each page with its go-live day and escapes the address', () => {
    const xml = sitemapXml('https://hydromart.id', [{ path: '/', lastmod: '2026-12-01' }, { path: '/a&b', lastmod: null }]);
    expect(xml).toContain('<loc>https://hydromart.id/</loc><lastmod>2026-12-01</lastmod>');
    expect(xml).toContain('<loc>https://hydromart.id/a&amp;b</loc></url>');
    expect(xml.startsWith('<?xml')).toBe(true);
  });
});
