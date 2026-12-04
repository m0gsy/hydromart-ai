// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ access: { kind: 'ok', read: true, manage: false, stop: false, role: 'HEAD_OFFICE' } as { kind: string }, notes: [] as unknown[] }));
vi.mock('@/lib/auth/session', () => ({ requireSession: async () => ({ sub: 'me', role: 'HEAD_OFFICE', depotId: null, exp: 0, token: 't' }) }));
vi.mock('@/lib/agents/access', () => ({ teamAccess: async () => h.access }));
vi.mock('@/lib/db', () => ({ prisma: { chartNote: { findMany: async () => h.notes } } }));
vi.mock('@/lib/read/load', () => ({
  readerFor: () => {
    throw new Error('no reader in this test');
  },
  Run: class {},
  yesterdayOf: () => '2026-11-17',
}));
vi.mock('./actions', () => ({ addNoteAction: async () => undefined, deleteNoteAction: async () => undefined }));
vi.mock('@/components/shell', () => ({ Shell: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('@/lib/nav-env', () => ({ navEnv: () => ({ wa2: false, attribution: false, booking: false, upsell: false, video: false, gbp: false, invoices: false }) }));

import CatatanPage from './page';

const note = (id: string, createdBy: string, text: string) => ({ id, date: '2026-11-17', depotId: null, kind: 'ACARA', text, createdBy, createdAt: new Date('2026-11-17T01:00:00Z') });
const render = async (q: Record<string, string> = {}) => {
  document.body.innerHTML = renderToStaticMarkup(await CatatanPage({ searchParams: Promise.resolve(q) }));
  return document.body;
};

beforeEach(() => {
  h.access = { kind: 'ok' };
  h.notes = [note('1', 'me', 'Acara bazar, Summarecon'), note('2', 'other', 'Promo bersama')];
});

describe('/ringkasan/catatan', () => {
  it('lists the notes, a Hapus button only on the own one, and the add form', async () => {
    const body = await render();
    expect(body.textContent).toContain('Acara bazar, Summarecon');
    expect(body.textContent).toContain('Promo bersama');
    expect(body.querySelectorAll('input[name=id]')).toHaveLength(1);
    expect(body.querySelector('textarea[name=isi]')?.getAttribute('maxlength')).toBe('140');
    expect(body.querySelector('select[name=jenis]')?.textContent).toContain('Acara');
  });
  it('says a refused text in words, from a fixed table only', async () => {
    expect((await render({ e: 'PERSONAL' })).textContent).toContain('tidak boleh memuat nomor telepon');
    expect((await render({ e: 'rm -rf' })).querySelector('[role=alert]')).toBeNull();
  });
  it('shows no notes and no form to a person without access', async () => {
    h.access = { kind: 'none' };
    const body = await render();
    expect(body.textContent).toContain('Anda belum punya akses');
    expect(body.querySelector('textarea')).toBeNull();
  });
});
