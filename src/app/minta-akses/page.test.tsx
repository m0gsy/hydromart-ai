// @vitest-environment jsdom
import axe from 'axe-core';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/auth/session', () => ({
  requireSession: vi.fn(async () => ({ sub: '11111111-1111-4111-8111-111111111111', role: 'FINANCE', depotId: null, exp: 0, token: 'jwt' })),
}));
vi.mock('@/lib/db', () => ({ prisma: {} }));
vi.mock('next/server', () => ({ after: () => undefined }));

import { requireSession } from '@/lib/auth/session';

import type { RequestState } from './actions';
import MintaAksesPage from './page';
import { RequestForm } from './request-form';

const AXE = { rules: { 'color-contrast': { enabled: false }, 'target-size': { enabled: false } } };
const ENTITY = '3f1e2d4c-8b7a-4f60-9e21-5c4b3a291807';

async function show(untuk?: string | string[]) {
  const page = await MintaAksesPage({ searchParams: Promise.resolve({ untuk }) });
  document.body.innerHTML = renderToStaticMarkup(page);
  document.title = 'Minta akses | HYDROMART AI';
  return document.body.textContent ?? '';
}

beforeAll(() => {
  document.documentElement.lang = 'id';
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

describe('Minta akses', () => {
  it('checks the session before any data is read (the query is read first only to return to it), and comes back to this very request after a sign-in', async () => {
    await show('money');
    expect(requireSession).toHaveBeenLastCalledWith('/minta-akses?untuk=money');
  });

  it('says in plain Indonesian what is asked for, asks for no free text, and carries the target in the form', async () => {
    const text = await show('money');
    expect(text).toContain('Minta akses ke data keuangan.');
    expect(text).toContain('FINANCE');
    expect(document.querySelector('textarea, input:not([type="hidden"])')).toBeNull();
    expect(document.querySelector('input[name="untuk"]')?.getAttribute('value')).toBe('money');
    expect(document.querySelector('button[type="submit"]')?.textContent).toBe('Kirim permintaan');
  });

  it('names legal entities by count, and carries their ids in the form', async () => {
    expect(await show(ENTITY)).toContain('Minta akses ke data satu badan hukum.');
    expect(document.querySelector('input[name="untuk"]')?.getAttribute('value')).toBe(ENTITY);
  });

  it.each([undefined, 'omzet', ['money', 'hr'], `${ENTITY},${ENTITY}`])('says it does not know the request for %j, with no form', async (untuk) => {
    const text = await show(untuk);
    expect(text).toContain('Permintaan tidak dikenali');
    expect(document.querySelector('form')).toBeNull();
  });

  it('has nothing axe-core reports, with the form or without', { timeout: 30_000 }, async () => {
    for (const untuk of ['money', 'omzet']) {
      await show(untuk);
      const { violations } = await axe.run(document, AXE);
      expect(violations.map((v) => `${v.id}: ${v.help} ${v.nodes[0]?.html.slice(0, 200)}`)).toEqual([]);
    }
  });
});

describe('the form', () => {
  async function submitWith(answer: RequestState) {
    const action = vi.fn(async (_state: RequestState, form: FormData) => {
      void form;
      return answer;
    });
    const host = document.createElement('div');
    document.body.replaceChildren(host);
    const root = createRoot(host);
    await act(async () => root.render(<RequestForm action={action} untuk="money" />));
    const form = host.querySelector('form')!;
    await act(async () => {
      form.requestSubmit();
    });
    return { host, action, root };
  }

  it('announces the answer in a status region: sent, already asked today, over the limit', async () => {
    for (const [state, text] of [
      [{ kind: 'sent', message: 'Permintaan tercatat dan sedang dikirim ke pemberi akses.' }, 'Permintaan tercatat dan sedang dikirim ke pemberi akses.'],
      [{ kind: 'again', message: 'Permintaan untuk data ini sudah tercatat hari ini.' }, 'sudah tercatat hari ini'],
      [{ kind: 'limit', message: 'Sudah 3 permintaan dalam 1 jam terakhir. Coba lagi nanti.' }, '3 permintaan'],
    ] as [RequestState, string][]) {
      const { host, action, root } = await submitWith(state);
      expect(action).toHaveBeenCalledTimes(1);
      expect(new FormData(host.querySelector('form')!).get('untuk')).toBe('money');
      const status = host.querySelector('[role="status"]');
      expect(status?.textContent).toContain(text);
      expect(status?.className).not.toContain('sr-only');
      await act(async () => root.unmount());
    }
  });

  it('announces an error as an alert', async () => {
    const { host, root } = await submitWith({ kind: 'error', message: 'Permintaan belum tercatat. Coba lagi sebentar.' });
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('Permintaan belum tercatat. Coba lagi sebentar.');
    expect(host.querySelector('[role="status"]')?.textContent).toBe('');
    await act(async () => root.unmount());
  });
});
