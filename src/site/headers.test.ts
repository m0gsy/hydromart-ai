// @ts-expect-error Next's compiled path-to-regexp ships no types; it is the matcher Next itself uses for header sources
import { pathToRegexp } from 'next/dist/compiled/path-to-regexp';
import { describe, expect, it } from 'vitest';

import nextConfig from '../../next.config';

// The global "no frame" headers would replace the site handlers' same-name headers (their CSP), so /situs skips
// them and the handlers set the full set themselves. Only /situs and what is under it: /situsx and /situs-foo keep the rule.
describe('next.config headers', () => {
  it('skips the global header rule for /situs and its paths only', async () => {
    const rules = (await nextConfig.headers!()).filter((r) => r.headers.some((h) => h.key === 'X-Frame-Options' && h.value === 'DENY'));
    expect(rules).toHaveLength(1);
    const re = pathToRegexp(rules[0]!.source);
    for (const path of ['/situs', '/situs/', '/situs/x', '/situs/sitemap.xml', '/situs/robots.txt', '/dok/p/x.y']) expect(re.test(path), path).toBe(false);
    for (const path of ['/', '/inbox', '/situsx', '/situs-foo', '/klaim', '/klaim/situs', '/a/situs', '/dokumen', '/dokx', '/a/dok']) expect(re.test(path), path).toBe(true);
  });
});
