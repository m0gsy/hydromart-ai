// @vitest-environment jsdom
import axe from 'axe-core';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';

import { canApprove, type RuleCheck } from '@/components/approval';
import { STATES } from '@/components/data-state';

import KitPage from './page';

beforeAll(() => {
  // What the root layout adds around every page.
  document.documentElement.lang = 'id';
  document.title = 'Kit desain | HYDROMART AI';
  document.body.innerHTML = renderToStaticMarkup(<KitPage />);
});

describe('/kit', () => {
  it('shows every data and AI component in the seven states, in the kit order', () => {
    const rows = [...document.querySelectorAll('[data-kit-component]')];
    expect(rows.length).toBe(14);
    for (const row of rows) {
      const shown = [...row.querySelectorAll('figure[data-state]')].map((cell) => cell.getAttribute('data-state'));
      expect(shown, row.getAttribute('data-kit-component') ?? '').toEqual(STATES.map((s) => s.id));
    }
  });

  // axe-core on the page as served, every component and both screens at both widths. jsdom has
  // no layout and loads no stylesheet, so contrast and target size cannot be measured here:
  // the Lighthouse step of CI's `image` job measures them on the running image. Seconds of CPU on
  // a page this long: beside the other test files it ran past vitest's 5 s default.
  it('has nothing axe-core reports', { timeout: 30_000 }, async () => {
    const { violations, passes } = await axe.run(document, {
      rules: { 'color-contrast': { enabled: false }, 'target-size': { enabled: false } },
    });
    const found = violations.map((v) => `${v.id} (${v.nodes.length}): ${v.help} ${v.nodes[0]?.target.join(' ')}`);
    expect(found).toEqual([]);
    // A run that checked nothing would also find nothing.
    expect(passes.length).toBeGreaterThan(10);
  });

  it('opens with the identity sections of the Akrab kit, computed from the tokens', () => {
    const headings = [...document.querySelectorAll('h2')].map((h) => h.textContent);
    for (const h of ['Bagaimana logo dipakai?', 'Warna apa untuk apa?', 'Ukuran huruf berapa?', 'Jarak', 'Bentuk dan sentuhan', 'Ikon', 'Tombol, saklar, menu bawah', 'Cara menulis']) {
      expect(headings, h).toContain(h);
    }
    // Three logo forms plus the shell's own two logos, and the dashed partner slot.
    expect(document.querySelectorAll('#logo img[alt="HYDROMART"]').length).toBe(3);
    expect(document.querySelector('#logo')?.textContent).toContain('logo mitra');
    // Contrast is computed, not typed: ink on white is 18,2:1 and on the page background 16,5:1.
    expect(document.querySelector('#warna')?.textContent).toContain('ink #10161f');
    expect(document.querySelector('#warna')?.textContent).toContain('Kontras di putih 18,2:1, di latar 16,5:1');
    expect(document.querySelector('#warna li')?.textContent).toContain('data (brand) #0066cc');
    expect(document.querySelector('#warna')?.textContent).toContain('Latar info dan saran AI');
    expect(document.querySelectorAll('#ikon li').length).toBe(16);
    expect(document.querySelector('#menulis')?.textContent).toContain('Belum ada data, bukan nol');
    expect(document.body.textContent).toContain('Semua angka dan nama adalah data contoh.');
  });

  it('shows the shell with Ringkasan active and the sample chip', () => {
    expect(document.querySelector('nav[aria-label="Bagian"] [aria-current="page"]')?.textContent?.trim()).toBe('Ringkasan');
    expect(document.querySelector('header')?.textContent).toContain('Ringkasan');
    expect(document.body.textContent).toContain('Data contoh');
  });

  it('labels the examples as made up', () => {
    expect(document.body.textContent).toContain('Contoh tampilan, data rekaan');
  });
});

describe('canApprove', () => {
  const pass: RuleCheck = { result: 'pass', text: 'a' };
  const manual: RuleCheck = { result: 'manual', text: 'b' };
  const fail: RuleCheck = { result: 'fail', text: 'c' };

  it('needs every check passed and every manual one ticked', () => {
    expect(canApprove([pass], new Set())).toBe(true);
    expect(canApprove([pass, manual], new Set())).toBe(false);
    expect(canApprove([pass, manual], new Set([1]))).toBe(true);
    expect(canApprove([pass, manual, fail], new Set([1]))).toBe(false);
  });

  it('counts each manual check on its own: one tick never stands for two', () => {
    const second: RuleCheck = { result: 'manual', text: 'd' };
    expect(canApprove([manual, pass, second], new Set([0]))).toBe(false);
    expect(canApprove([manual, pass, second], new Set([2]))).toBe(false);
    expect(canApprove([manual, pass, second], new Set([0, 2]))).toBe(true);
  });
});
