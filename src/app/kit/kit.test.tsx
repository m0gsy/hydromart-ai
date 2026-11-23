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
  // the Lighthouse step of CI's `image` job measures them on the running image.
  it('has nothing axe-core reports', async () => {
    const { violations } = await axe.run(document, {
      rules: { 'color-contrast': { enabled: false }, 'target-size': { enabled: false } },
    });
    const found = violations.map((v) => `${v.id} (${v.nodes.length}): ${v.help} ${v.nodes[0]?.target.join(' ')}`);
    expect(found).toEqual([]);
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
    expect(canApprove([pass], false)).toBe(true);
    expect(canApprove([pass, manual], false)).toBe(false);
    expect(canApprove([pass, manual], true)).toBe(true);
    expect(canApprove([pass, manual, fail], true)).toBe(false);
  });
});
