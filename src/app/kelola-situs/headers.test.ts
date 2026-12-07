// @ts-expect-error Next's compiled path-to-regexp ships no types; it is the matcher Next itself uses for header sources
import { pathToRegexp } from 'next/dist/compiled/path-to-regexp';
import { describe, expect, it } from 'vitest';

import nextConfig from '../../../next.config';

// The global "no frame" headers skip the public site (/situs, whose handlers set their own full header set; see
// src/site/headers.test.ts) and the staff preview of a site page, which the CMS editor frames from its own origin. Next matches header sources case-insensitively, but the app router is case-sensitive (an
// upper-case path is a 404 and never reaches the preview handler), so the exclusion cannot open anything else.
describe('next.config headers', () => {
  it('keeps the global frame ban on every staff path but /kelola-situs/<slug>/pratinjau', async () => {
    const rules = (await nextConfig.headers!()).filter((r) => r.headers.some((h) => h.key === 'X-Frame-Options' && h.value === 'DENY'));
    expect(rules).toHaveLength(1);
    const re = pathToRegexp(rules[0]!.source);
    const denied = (path: string) => re.test(path);
    for (const path of ['/', '/inbox', '/situsx', '/kelola-situs', '/kelola-situs/peluang', '/kelola-situs/x/pratinjau/', '/kelola-situs/x/pratinjau/y', '/kelola-situs/x/y/pratinjau', '/kelola-situs/x1/pratinjau']) {
      expect(denied(path), path).toBe(true);
    }
    expect(denied('/kelola-situs/peluang/pratinjau')).toBe(false);
    expect(denied('/situs/x')).toBe(false);
  });

  it('runs nothing from a video file (AI-18b): /api/video/* gets a sandbox policy, set after the global one so it replaces it', async () => {
    const all = await nextConfig.headers!();
    const video = all.filter((r) => r.headers.some((h) => h.key === 'Content-Security-Policy' && h.value.startsWith('sandbox')));
    expect(video).toHaveLength(1);
    expect(video[0]!.headers).toEqual([{ key: 'Content-Security-Policy', value: "sandbox; default-src 'none'; frame-ancestors 'none'" }]);
    const re = pathToRegexp(video[0]!.source);
    for (const path of ['/api/video/a/clips', '/api/video/a/clips/b', '/api/video/a/clips/b/status']) expect(re.test(path), path).toBe(true);
    for (const path of ['/api/videox', '/video/a', '/api/other/video']) expect(re.test(path), path).toBe(false);
    // Next sends the last matching rule's value of a header name; the global frame ban comes first.
    expect(all.indexOf(video[0]!)).toBeGreaterThan(all.findIndex((r) => r.headers.some((h) => h.key === 'X-Frame-Options')));
  });
});
