// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FORM_CONSENT_VERSION } from '@/lib/leads/consent-text';
import { parseLead } from '@/lib/leads/schema';
import { renderPage, type RenderCtx } from './render';
import { SCRIPT } from './script';

// The shipped SCRIPT, run against the rendered form: what the browser really posts to the lead route.
const flush = () => new Promise((r) => setTimeout(r, 0));
type Post = { url: string; body: Record<string, unknown> };
let posts: Post[];

async function boot(reply: { ok: boolean; body: unknown } = { ok: true, body: {} }, slug: 'konsultasi' | 'depot' = 'konsultasi') {
  const ctx: RenderCtx = { mode: 'live', page: { slug, title: slug, metaTitle: slug, metaDescription: slug }, origin: null, indexable: false, waNumber: '628123456789', privacyUrl: null, contactEmail: null };
  document.body.innerHTML = /<body>([\s\S]*)<\/body>/.exec(renderPage(ctx, `/${slug}`))![1]!;
  const el = document.createElement('script');
  el.dataset.hit = '/_hit';
  el.dataset.slug = 'konsultasi';
  el.dataset.ai = '';
  Object.defineProperty(document, 'currentScript', { value: el, configurable: true });
  vi.stubGlobal('fetch', async (url: string, init?: { body?: string }) => {
    if (url.endsWith('/api/public/lead-token')) return { ok: true, json: async () => ({ token: 'tok' }) };
    if (url.endsWith('/api/public/leads')) {
      posts.push({ url, body: JSON.parse(init!.body!) });
      return { ok: reply.ok, json: async () => reply.body };
    }
    return { ok: true, json: async () => ({}) };
  });
  (0, eval)(SCRIPT);
  await flush();
}
const form = () => document.getElementById('konsul-form') as HTMLFormElement;
const set = (name: string, value: string) => ((form().elements.namedItem(name) as HTMLInputElement).value = value);
const submit = async () => {
  form().dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
  await flush();
};
const fill = () => {
  set('fullName', 'Budi Santoso');
  set('phone', '0812 3456 7890');
  set('locationText', 'Setu, Kab. Bekasi');
  (form().querySelector('input[name=locationOwnership][value=RENTED]') as HTMLInputElement).checked = true;
};

beforeEach(() => {
  posts = [];
});
afterEach(() => vi.unstubAllGlobals());

describe('the shipped form script', () => {
  it('opens the form, gives back the space it kept, and posts consent as true, with the radio and the place text', async () => {
    await boot();
    expect(form().hidden).toBe(false);
    expect(document.getElementById('konsul')!.classList.contains('muat')).toBe(false);
    fill();
    (form().elements.namedItem('consent') as HTMLInputElement).checked = true;
    await submit();
    expect(posts).toHaveLength(1);
    const b = posts[0]!.body;
    expect(b).toMatchObject({ consent: true, consentVersion: FORM_CONSENT_VERSION, locationOwnership: 'RENTED', locationText: 'Setu, Kab. Bekasi', fullName: 'Budi Santoso', formToken: 'tok' });
    expect(b).not.toHaveProperty('city');
    expect(parseLead(b)).toMatchObject({ ok: true, value: { locationText: 'Setu, Kab. Bekasi', locationOwnership: 'RENTED' } });
  });

  it('posts consent as false when the box is not ticked, and shows the field messages from the server', async () => {
    await boot({ ok: false, body: { code: 'INVALID', errors: { consent: 'x', locationText: 'y', locationOwnership: 'z' } } });
    fill();
    await submit();
    expect(posts[0]!.body.consent).toBe(false);
    expect(parseLead(posts[0]!.body)).toMatchObject({ ok: false, errors: { consent: expect.any(String) } });
    expect(document.getElementById('e-locationText')!.textContent).toBe('Tulis kecamatan dan kota, contoh: Setu, Kab. Bekasi.');
    expect(document.getElementById('e-locationOwnership')!.hidden).toBe(false);
    expect(document.getElementById('e-fullName')!.hidden).toBe(true);
    expect(form().elements.namedItem('locationText')).toBe(document.activeElement);
  });

  it('says what is wrong with the name and the number in words of its own', async () => {
    await boot({ ok: false, body: { code: 'INVALID', errors: { fullName: 'x', phone: 'y' } } });
    await submit();
    expect(document.getElementById('e-fullName')!.textContent).toBe('Tulis nama lengkap Anda, tanpa tautan.');
    expect(document.getElementById('e-phone')!.textContent).toBe('Tulis nomor WhatsApp yang aktif, contoh: 0812 3456 7890.');
    expect((form().elements.namedItem('fullName') as HTMLInputElement).getAttribute('aria-invalid')).toBe('true');
  });
});

describe('the depot list', () => {
  const names = () => [...document.querySelectorAll<HTMLElement>('[data-wilayah] li')].filter((l) => !l.hidden && !l.closest<HTMLElement>('[data-wilayah]')!.hidden).map((l) => l.textContent);
  const press = (id: string) => document.querySelector<HTMLButtonElement>(`.skema [data-pilih=${id}]`)!.click();
  const search = (v: string) => {
    const q = document.getElementById('cari-depot') as HTMLInputElement;
    q.value = v;
    q.dispatchEvent(new Event('input'));
  };
  const line = () => document.getElementById('depot-ringkas')!.textContent;

  it('filters by a bubble or a region button and by name, both at once, and starts over', async () => {
    await boot(undefined, 'depot');
    const all = names().length;
    press('depok');
    expect(names()).toEqual(['Beji', 'Mahoni', 'Pal', 'Pengasinan', 'Tugu Cimanggis']);
    expect([...document.querySelectorAll('[aria-pressed=true]')].map((b) => (b as HTMLElement).dataset.pilih)).toEqual(['depok', 'depok']);
    search(' BEJI ');
    expect(names()).toEqual(['Beji']);
    expect(line()).toBe('Menampilkan 1 nama depot.');
    search('jatiasih');
    expect(names()).toEqual([]);
    expect(document.getElementById('depot-kosong')!.hidden).toBe(false);
    document.getElementById('depot-ulang')!.click();
    expect(names()).toHaveLength(all);
    expect(document.getElementById('depot-kosong')!.hidden).toBe(true);
  });
});

describe('the phone menu', () => {
  it('closes on Escape and on a link', async () => {
    await boot(undefined, 'depot');
    const menu = document.querySelector<HTMLDetailsElement>('.menu')!;
    menu.open = true;
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(menu.open).toBe(false);
    menu.open = true;
    menu.querySelector('a')!.addEventListener('click', (e) => e.preventDefault());
    menu.querySelector('a')!.click();
    expect(menu.open).toBe(false);
  });
});
