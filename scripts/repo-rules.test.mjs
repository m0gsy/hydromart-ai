import { describe, expect, it } from 'vitest';
import { scan } from './repo-rules.mjs';

// Fixtures are built from escapes and parts, for the reason the checker gives: this file is
// scanned too.
const rules = (path, text) => scan(path, text).map((v) => v.rule);

describe('repo rules', () => {
  it('passes Indonesian copy written with token classes', () => {
    const tsx = '<p className="type-body text-ink border-rule bg-paper">Calon mitra</p>';
    expect(rules('src/app/page.tsx', tsx)).toEqual([]);
  });

  it('refuses an emoji and keeps the copyright sign', () => {
    expect(rules('README.md', 'Siap \u{1F680}')).toEqual(['emoji']);
    expect(rules('README.md', '\u00a9 2026 HYDROMART')).toEqual([]);
  });

  it('refuses a long dash anywhere', () => {
    expect(rules('README.md', 'satu \u2014 dua')).toEqual(['em-dash']);
    expect(rules('.github/workflows/ci.yml', 'run: echo \u2015')).toEqual(['em-dash']);
  });

  it('refuses either hydromart-digital secret name', () => {
    expect(rules('src/lib/a.ts', `process.env.${['JWT', 'ACCESS', 'SECRET'].join('_')}`)).toEqual([
      'secret',
    ]);
    expect(rules('.env.example', `${['INTERNAL', 'SERVICE', 'KEY'].join('_')}=x`)).toEqual([
      'secret',
    ]);
  });

  it('refuses the banned wording in any case', () => {
    expect(rules('src/app/page.tsx', ['Peluang inves', 'tasi'].join(''))).toEqual(['wording']);
    expect(rules('README.md', ['INVES', 'TOR'].join(''))).toEqual(['wording']);
  });

  it('refuses gradients, shadows and the default palette under src/', () => {
    expect(rules('src/app/a.tsx', '<div className="bg-linear-to-r">')).toEqual(['gradient']);
    expect(rules('src/app/a.css', 'background: radial-gradient(red, blue);')).toEqual(['gradient']);
    expect(rules('src/app/a.tsx', '<div className="shadow-md">')).toEqual(['shadow']);
    expect(rules('src/app/a.css', 'box-shadow: 0 1px 2px var(--x);')).toEqual(['shadow']);
    expect(rules('src/app/a.css', 'box-shadow: none;')).toEqual([]);
    expect(rules('src/app/a.tsx', '<div className="text-blue-500 bg-white">')).toEqual(['palette']);
  });

  it('leaves style words alone outside src/', () => {
    expect(rules('README.md', 'no shadow-md, no bg-linear-to-r, no text-blue-500')).toEqual([]);
  });

  it('allows the token colours and refuses any other hex under src/', () => {
    expect(rules('src/lib/chart.ts', "const actual = '#0066CC';")).toEqual([]);
    expect(rules('src/lib/chart.ts', "const seq = '#a8c8f0';")).toEqual([]);
    expect(rules('src/lib/chart.ts', "const old = '#0c97ac';")).toEqual(['hex']);
    expect(rules('src/lib/chart.ts', "const nobody = '#3b82f6';")).toEqual(['hex']);
  });

  it('reports the line it found', () => {
    expect(scan('README.md', 'ok\nsatu \u2014 dua')[0]).toMatchObject({ line: 2, rule: 'em-dash' });
  });
  it('refuses flags and keycaps, which are not pictographs', () => {
    expect(rules('README.md', `Bendera ${String.fromCodePoint(0x1f1ee, 0x1f1e9)}`)).toEqual(['emoji']);
    expect(rules('README.md', `langkah 1${String.fromCodePoint(0xfe0f, 0x20e3)}`)).toEqual(['emoji']);
  });

  it('finds a secret name inside a longer name', () => {
    const name = ['JWT', 'ACCESS', 'SECRET'].join('_');
    expect(rules('src/lib/a.ts', `process.env.MY_${name}`)).toEqual(['secret']);
    expect(rules('.env.example', `${['INTERNAL', 'SERVICE', 'KEY'].join('_')}_FILE=x`)).toEqual(['secret']);
  });

  it('checks every code and markup file under src/, sides and sub-utilities included', () => {
    expect(rules('src/app/a.jsx', '<div className="bg-red-500">')).toEqual(['palette']);
    expect(rules('src/app/icon.svg', '<path fill="#123456"/>')).toEqual(['hex']);
    expect(rules('src/app/a.tsx', '<div className="border-t-red-500">')).toEqual(['palette']);
    expect(rules('src/app/a.tsx', '<div className="ring-offset-mauve-300">')).toEqual(['palette']);
  });

  it('allows shadow-none and refuses short hex and colour functions', () => {
    expect(rules('src/app/a.tsx', '<div className="shadow-none">')).toEqual([]);
    expect(rules('src/app/a.css', 'color: #fff;')).toEqual(['hex']);
    expect(rules('src/app/a.css', 'color: rgb(0 0 0);')).toEqual(['colour-fn']);
    expect(rules('src/app/a.css', 'color: oklch(60% 0.1 250);')).toEqual(['colour-fn']);
  });

  it('holds the public site to plain HTML: no script file, outside address, cookie, tracker, markup injection, style attribute or promise', () => {
    const site = 'src/site/render.ts';
    expect(rules(site, '<script src="https://x.test/a.js"></script>')).toEqual(['site-script', 'site-origin']);
    expect(rules(site, '<script src="//x.test/a.js"></script>')).toEqual(['site-script']);
    expect(rules(site, '<script src="/\\x.test/a.js"></script>')).toEqual(['site-script']);
    expect(rules(site, '<script src="${base}/skrip/a.js" defer></script>')).toEqual([]);
    expect(rules(site, '<script src="/a.js"></script>')).toEqual([]);
    expect(rules(site, '<a href="https://contoh.test">x</a>')).toEqual(['site-origin']);
    expect(rules(site, 'document.cookie = 1')).toEqual(['site-storage']);
    expect(rules(site, 'window.localStorage')).toEqual(['site-storage']);
    expect(rules(site, 'googletagmanager')).toEqual(['site-tracker']);
    expect(rules(site, 'el.innerHTML = x')).toEqual(['site-markup']);
    expect(rules(site, '<p style="color:red">')).toEqual(['site-style-attr']);
    expect(rules('src/app/situs/route.ts', ['Hasil', 'pasti', 'untung'].join(' '))).toEqual(['site-promise']);
    expect(rules(site, 'Konsultasi calon mitra, href="${hrefTo(mode, path)}"')).toEqual([]);
  });

  it('gives the site its own palette, and opens the wording and shadow rules for one file each', () => {
    const word = ['inves', 'tor'].join('');
    expect(rules('src/site/content.ts', `Untuk ${word}`)).toEqual([]);
    for (const path of ['src/site/css.ts', 'src/site/render.ts', 'src/lib/a.ts', 'README.md']) expect(rules(path, `Untuk ${word}`), path).toEqual(['wording']);
    expect(rules('src/site/css.ts', 'box-shadow:0 16px 32px #041e4a4d')).toEqual([]);
    expect(rules('src/site/content.ts', 'box-shadow:0 16px 32px #041e4a4d')).toEqual(['shadow']);
    expect(rules('src/site/render.ts', 'fill="#7EDC84"')).toEqual([]);
    expect(rules('src/site/render.ts', 'fill="#d9e7fa"')).toEqual(['hex']);
    expect(rules('src/app/a.tsx', "'#7edc84'")).toEqual(['hex']);
  });

  it('leaves the site rules off other files and off the site tests', () => {
    expect(rules('src/lib/content/rules.ts', ['pasti', 'untung'].join(' '))).toEqual([]);
    expect(rules('src/site/render.test.ts', '<a href="https://contoh.test">x</a>')).toEqual([]);
  });
});
