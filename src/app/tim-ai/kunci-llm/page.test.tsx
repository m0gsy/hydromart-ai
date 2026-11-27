// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { PrismaClient } from '@/generated/prisma/client';
import { setLlmPrimary } from '@/lib/agents/control';
import { forgetKeyState, REST_MS } from '@/lib/llm/keys';

const ME = '11111111-1111-4111-8111-111111111111';
const SUB = 'test-subscription-key-0000';
const PAYG = 'test-payg-key-1111';

vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));
vi.mock('@/lib/auth/session', () => ({ requireSession: vi.fn(async () => ({ sub: ME, role: 'SUPER_ADMIN', depotId: null, exp: 0, token: 'jwt' })) }));
const state = vi.hoisted(() => ({ findSettings: vi.fn(), findSwitches: vi.fn() }));
vi.mock('@/lib/db', () => ({ prisma: { llmKeySettings: { findUnique: state.findSettings }, llmKeySwitch: { findMany: state.findSwitches } } }));
const access = vi.hoisted(() => vi.fn());
vi.mock('@/lib/agents/access', () => ({ teamAccess: (...a: unknown[]) => access(...a) }));

import KunciLlmPage from './page';

async function show() {
  document.body.innerHTML = renderToStaticMarkup(<>{await KunciLlmPage({})}</>);
  return document.body.textContent ?? '';
}
const ok = (role: string) => ({ kind: 'ok', read: true, manage: true, stop: true, role });

beforeEach(() => {
  vi.clearAllMocks();
  forgetKeyState();
  vi.stubEnv('LLM_ANTHROPIC_API_KEY', SUB);
  vi.stubEnv('LLM_ANTHROPIC_API_KEY_PAYG', '');
  access.mockResolvedValue(ok('SUPER_ADMIN'));
  state.findSettings.mockResolvedValue(null);
  state.findSwitches.mockResolvedValue([]);
});

describe('the Kunci LLM page', () => {
  it('shows a SUPER_ADMIN the key names, the choice and no key value', async () => {
    const text = await show();
    expect(text).toContain('Kredit langganan Claude: terpasang');
    expect(text).toContain('Bayar per pakai: belum');
    expect(text).toContain('Belum pernah pindah kunci.');
    expect(text).not.toContain(SUB);
    expect(text).not.toContain(PAYG);
    expect((document.querySelector('input[value="SUBSCRIPTION"]') as HTMLInputElement).defaultChecked).toBe(true);
  });

  it('shows the key that is resting and the last switches, in WIB', async () => {
    const at = new Date(Date.now() - 10 * 60_000);
    state.findSwitches.mockResolvedValue([{ id: 'a', at, from: 'SUBSCRIPTION', to: 'PAYG', reason: 'kredit habis', purpose: 'ask' }]);
    state.findSettings.mockResolvedValue({ primary: 'PAYG' });
    const text = await show();
    expect(text).toContain('Kredit langganan Claude sedang istirahat karena kredit habis');
    expect(text).toContain('WIB');
    expect((document.querySelector('input[value="PAYG"]') as HTMLInputElement).defaultChecked).toBe(true);
    state.findSwitches.mockResolvedValue([{ id: 'a', at: new Date(Date.now() - REST_MS - 1000), from: 'SUBSCRIPTION', to: 'PAYG', reason: 'kredit habis', purpose: 'ask' }]);
    expect(await show()).toContain('Kedua kunci dipakai sesuai pilihan utama.');
  });

  it('refuses every other role and reads nothing for it', async () => {
    for (const role of ['DIREKTUR', 'HEAD_OFFICE', 'FINANCE']) {
      access.mockResolvedValue(ok(role));
      expect(await show()).toContain('hanya untuk SUPER_ADMIN');
    }
    access.mockResolvedValue({ kind: 'none' });
    expect(await show()).toContain('belum punya akses');
    expect(state.findSettings).not.toHaveBeenCalled();
  });
});

describe('setLlmPrimary', () => {
  const db = () => {
    const upsert = vi.fn();
    const create = vi.fn();
    return { upsert, create, db: { llmKeySettings: { upsert }, agentWorkLog: { create } } as unknown as PrismaClient };
  };
  const who = { sub: ME, role: 'SUPER_ADMIN' };
  const a = (role: string) => ({ read: true, manage: true, stop: true, role });

  it('saves the choice and audits it for SUPER_ADMIN', async () => {
    const t = db();
    expect(await setLlmPrimary(t.db, who, a('SUPER_ADMIN'), 'PAYG')).toEqual({ ok: true, done: 'LLM_PRIMARY_SET' });
    expect(t.upsert).toHaveBeenCalledOnce();
    expect(t.create.mock.calls[0]?.[0].data).toMatchObject({ agentId: 'llm', kind: 'LLM_PRIMARY_SET', summary: 'by=SUPER_ADMIN primary=PAYG' });
  });

  it('refuses another role and a value that is no slot, writing nothing', async () => {
    const t = db();
    expect(await setLlmPrimary(t.db, who, a('DIREKTUR'), 'PAYG')).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await setLlmPrimary(t.db, who, a('SUPER_ADMIN'), 'x')).toEqual({ ok: false, error: 'BAD_SETTINGS' });
    expect(t.upsert).not.toHaveBeenCalled();
    expect(t.create).not.toHaveBeenCalled();
  });
});
