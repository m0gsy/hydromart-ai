// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FORM_CONSENT_VERSION } from '@/lib/leads/consent-text';
import { parseLead } from '@/lib/leads/schema';
import { konsultasi } from './render';
import { SCRIPT } from './script';

// The shipped SCRIPT, run against the rendered form: what the browser really posts to the lead route.
const flush = () => new Promise((r) => setTimeout(r, 0));
type Post = { url: string; body: Record<string, unknown> };
let posts: Post[];

async function boot(reply: { ok: boolean; body: unknown } = { ok: true, body: {} }) {
  document.body.innerHTML = konsultasi({ waNumber: '628123456789', privacyUrl: null }, true);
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
  it('opens the form, hides the standalone WhatsApp button and posts consent as true, with the radio and the place text', async () => {
    await boot();
    expect(form().hidden).toBe(false);
    expect(document.getElementById('konsul-wa')!.hidden).toBe(true);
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
  });
});
