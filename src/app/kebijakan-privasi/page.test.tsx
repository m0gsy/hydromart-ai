// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import Page from './page';

describe('/kebijakan-privasi', () => {
  it('shows the version line, the four sections and the vendor AI line, with no session', () => {
    document.body.innerHTML = renderToStaticMarkup(<Page />);
    const text = document.body.textContent ?? '';
    expect(text).toContain('Berlaku sejak: 30 Desember 2026, versi 1.1');
    const h2 = [...document.querySelectorAll('h2')].map((h) => h.textContent);
    expect(h2).toEqual([
      '1. Siapa kami dan untuk siapa kebijakan ini',
      '2. Data yang kami kumpulkan dan untuk apa',
      '3. Siapa yang menerima data dan berapa lama disimpan',
      '4. Hak Anda, keamanan, dan kontak',
    ]);
    expect(text).toContain('Vendor AI kami adalah Anthropic, PBC.');
    for (const provider of ['Meta Platforms', 'BiznetGio', 'Backblaze, Inc.', 'Cloudflare, Inc.', 'Anthropic, PBC']) expect(text).toContain(provider);
    expect(document.querySelectorAll('table')).toHaveLength(2);
  });
});
