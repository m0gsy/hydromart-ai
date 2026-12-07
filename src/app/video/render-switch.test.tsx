// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// AI-18d: "Hentikan pembuatan video" on /video: what the switch says now, and the form that flips it with a reason.
const renderSwitchAction = vi.hoisted(() => vi.fn());
vi.mock('./actions', () => ({ renderSwitchAction }));
const db = vi.hoisted(() => ({ killSwitch: { findMany: vi.fn() } }));
vi.mock('@/lib/db', () => ({ prisma: db }));

import { renderSwitch } from './render-switch';

async function show() {
  document.body.innerHTML = renderToStaticMarkup(<>{await renderSwitch()}</>);
  return document.body;
}
const aksi = (b: HTMLElement) => b.querySelector('input[name="aksi"]')!.getAttribute('value');

describe('renderSwitch', () => {
  beforeEach(() => vi.clearAllMocks());

  it('offers to stop while making videos runs, with a required reason', async () => {
    db.killSwitch.findMany.mockResolvedValue([]);
    const b = await show();
    expect(b.textContent).toContain('Berjalan.');
    expect(aksi(b)).toBe('stop');
    expect(b.querySelector('button')!.textContent).toBe('Hentikan pembuatan video');
    const reason = b.querySelector('input[name="alasan"]')!;
    expect(reason.hasAttribute('required')).toBe(true);
    expect(reason.getAttribute('maxlength')).toBe('500');
    expect(db.killSwitch.findMany).toHaveBeenCalledWith({ where: { scope: { in: ['all', 'video:render'] }, engaged: true }, select: { scope: true } });
  });

  it('offers to start again once stopped; says so when all AI work is stopped instead', async () => {
    db.killSwitch.findMany.mockResolvedValue([{ scope: 'video:render' }]);
    let b = await show();
    expect(b.textContent).toContain('Dihentikan.');
    expect(aksi(b)).toBe('start');
    expect(b.querySelector('button')!.textContent).toBe('Nyalakan pembuatan video');
    expect(b.textContent).not.toContain('Tim AI');
    db.killSwitch.findMany.mockResolvedValue([{ scope: 'all' }]);
    b = await show();
    expect(b.textContent).toContain('semua kerja AI sedang dihentikan');
    expect(aksi(b)).toBe('stop');
  });

  it('says both when this switch and the one for all AI work are on, offering to start this one', async () => {
    db.killSwitch.findMany.mockResolvedValue([{ scope: 'video:render' }, { scope: 'all' }]);
    const b = await show();
    expect(b.querySelector('p')!.textContent).toBe('Dihentikan. "Buat video" ditolak sampai dinyalakan lagi. Semua kerja AI juga sedang dihentikan di Tim AI; video baru dibuat lagi setelah keduanya dinyalakan.');
    expect(aksi(b)).toBe('start');
  });

  it('reads switches it cannot read as stopped, as the queue does', async () => {
    db.killSwitch.findMany.mockRejectedValue(new Error('db'));
    const b = await show();
    expect(b.textContent).toContain('Dihentikan.');
    expect(aksi(b)).toBe('start');
  });
});
