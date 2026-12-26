import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { GET as file } from '@/app/situs/skrip/[file]/route';

import { aiOrigin, csp } from './respond';
import { SCRIPT, SCRIPT_FILE } from './script';

const get = (name: string) => file(new Request(`http://x.test/situs/skrip/${name}`), { params: Promise.resolve({ file: name }) });
afterEach(() => vi.unstubAllEnvs());

describe('the site script', () => {
  it('stays within 6 KB, parses, and uses no storage, cookie or markup injection', () => {
    expect(Buffer.byteLength(SCRIPT)).toBeLessThanOrEqual(6 * 1024);
    expect(() => new Function(SCRIPT)).not.toThrow();
    expect(SCRIPT).not.toMatch(/innerHTML|document\.cookie|localStorage|sessionStorage|eval\(/);
  });

  it('is served under its content hash for a year, and under no other name', async () => {
    vi.stubEnv('SITE_MODE', 'preview');
    expect(SCRIPT_FILE).toBe(`${createHash('sha256').update(SCRIPT).digest('hex').slice(0, 16)}.js`);
    const res = await get(SCRIPT_FILE);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(res.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    expect(await res.text()).toBe(SCRIPT);
    expect((await get('0000000000000000.js')).status).toBe(404);
  });

  it('is a 404 while the site is off', async () => {
    vi.stubEnv('SITE_MODE', '');
    expect((await get(SCRIPT_FILE)).status).toBe(404);
  });
});

describe('the site CSP', () => {
  it('adds only this origin for the script and the AI web for connect-src, keeping default-src none', () => {
    expect(csp('')).toMatch(/^default-src 'none'; style-src 'sha256-[A-Za-z0-9+/=]+'; script-src 'self'; img-src 'self' data:; media-src 'self'; font-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'$/);
    expect(csp('https://ai.hydromart-digital.com')).toContain("connect-src 'self' https://ai.hydromart-digital.com;");
    expect(csp('')).not.toContain('unsafe');
  });
});

describe('SITE_AI_ORIGIN', () => {
  it('reaches connect-src only as https, or http for localhost; anything else is blank and never throws', () => {
    const ai = (v: string) => aiOrigin({ SITE_AI_ORIGIN: v });
    expect(ai('https://ai.hydromart-digital.com/x')).toBe('https://ai.hydromart-digital.com');
    expect(ai('http://localhost:3000')).toBe('http://localhost:3000');
    expect(ai('http://127.0.0.1:3000')).toBe('http://127.0.0.1:3000');
    for (const bad of ['http://ai.example', 'ftp://x', 'javascript:alert(1)', 'not a url', '', "https://a.example; script-src *"]) {
      expect(ai(bad), bad).not.toMatch(/;|^http:\/\/ai/);
    }
    expect(ai('http://ai.example')).toBe('');
    expect(aiOrigin({})).toBe('');
  });

  it('never shows server text: the script does not read message or error texts', () => {
    expect(SCRIPT).not.toMatch(/\.message|textContent=er\[|textContent=m\|\|/);
  });
});
