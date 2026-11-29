import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { POST_MAX, REPLY_MAX, gbpChecks, gbpChecksPass } from './checks';

describe('gbpChecks', () => {
  it('passes a plain sentence', () => {
    expect(gbpChecksPass(gbpChecks('Terima kasih sudah memilih Hydromart.', 'reply'))).toBe(true);
  });
  it('holds the length limits of each kind', () => {
    expect(gbpChecks('a'.repeat(POST_MAX), 'post').length).toBe(true);
    expect(gbpChecks('a'.repeat(POST_MAX + 1), 'post').length).toBe(false);
    expect(gbpChecks('a'.repeat(REPLY_MAX), 'reply').length).toBe(true);
    expect(gbpChecks('a'.repeat(REPLY_MAX + 1), 'reply').length).toBe(false);
    expect(gbpChecks('   ', 'reply').length).toBe(false);
  });
  it('refuses a phone number and an email', () => {
    expect(gbpChecks('Hubungi 0812-3456-7890 ya', 'reply').personal).toBe(false);
    expect(gbpChecks('Tulis ke nama@contoh.id', 'reply').personal).toBe(false);
  });
  it('refuses a link in the text', () => {
    for (const t of ['lihat https://contoh.id/x', 'buka www.contoh.id', 'ke hydromart.com saja']) expect(gbpChecks(t, 'post').url, t).toBe(false);
  });
});

// AI-20: src/lib/gbp is the only code that knows Google, and it reaches neither calon mitra data (crm) nor the
// WhatsApp lines (wa). Every string literal is read, so an alias or ../ path does not slip by.
describe('isolation', () => {
  const files = (dir: string): string[] =>
    readdirSync(join(process.cwd(), dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${dir}/${e.name}`) : /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [`${dir}/${e.name}`] : []));
  const literals = (text: string) => [...text.matchAll(/(["'`])([^"'`\n]{1,200})\1/g)].map((m) => m[2]!);

  it('imports neither crm nor wa', () => {
    const own = files('src/lib/gbp');
    expect(own.length).toBeGreaterThan(3);
    const bad = own.filter((f) => literals(readFileSync(join(process.cwd(), f), 'utf8')).some((l) => /(^|\/)(crm|wa)(\/|$)/.test(l) && (l.startsWith('@/') || l.startsWith('.'))));
    expect(bad).toEqual([]);
  });
});
