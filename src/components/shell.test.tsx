// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { Shell } from './shell';

const FLAGS = { wa2: false, attribution: false, booking: false, upsell: false, video: false, gbp: false, invoices: false };
function render(props: Partial<React.ComponentProps<typeof Shell>> = {}) {
  document.body.innerHTML = renderToStaticMarkup(
    <Shell title="Tim AI" flags={FLAGS} crm="full" role="DIREKTUR" inbox={4} embedded path="/briefing" now={Date.parse('2026-11-18T03:00:00Z')} {...props}>
      <p>isi</p>
    </Shell>,
  );
  return document;
}
const current = (nav: string) => [...document.querySelectorAll(`nav[aria-label^="${nav}"] [aria-current="page"]`)].map((e) => e.textContent?.trim());

describe('Shell search', () => {
  const forms = () => [...document.querySelectorAll('form[role="search"]')] as HTMLFormElement[];

  it('is a GET form to /cari with a hidden label, once in the desktop header and once in the phone menu', () => {
    render({ path: '/' });
    expect(forms().length).toBe(2);
    for (const f of forms()) {
      expect(f.getAttribute('action')).toBe('/cari');
      expect(f.getAttribute('method')).toBe('get');
      const input = f.querySelector('input') as HTMLInputElement;
      expect(input.name).toBe('q');
      expect(input.placeholder).toBe('Cari agen, depot, atau calon mitra');
      expect(f.querySelector(`label[for="${input.id}"]`)?.textContent).toBe('Cari');
      expect(input.disabled).toBe(false);
    }
  });

  it('is shown but inert in a sample, and absent on the public pages', () => {
    render({ sample: true });
    expect(forms().every((f) => (f.querySelector('input') as HTMLInputElement).disabled)).toBe(true);
    for (const path of ['/situs/beranda', '/daftar-mitra/terima-kasih', '/masuk/gagal']) {
      render({ path });
      expect(forms().length).toBe(0);
    }
  });
});

describe('Shell', () => {
  it('lights the tab of the page and the sub-page under it', () => {
    render();
    expect(current('Bagian,')).toEqual(expect.arrayContaining(['Tim AI']));
    expect(current('Tim AI, halaman')).toEqual(['Briefing pagi']);
    expect(document.querySelector('header')?.textContent).toContain('Rabu, 18 Nov 2026');
    expect(document.querySelectorAll('img[alt="HYDROMART"]').length).toBe(2);
  });

  it('shows seven tabs with Calon mitra, and drops it for a reader the CRM does not let in', () => {
    render();
    const tabs = (n: Document) => [...n.querySelectorAll('nav[aria-label="Bagian"] > ul > li')].map((e) => e.textContent?.trim());
    expect(tabs(document)).toEqual(['Ringkasan', 'Depot', 'Calon mitra', 'Inbox', 'Tim AI', 'Pemasaran', 'Situs']);
    expect(document.querySelector('nav[aria-label="Bagian, menu bawah"]')?.textContent).toContain('Mitra');
    render({ crm: 'none' });
    expect(tabs(document)).not.toContain('Calon mitra');
    expect(document.querySelector('nav[aria-label="Bagian, menu bawah"]')?.textContent).not.toContain('Mitra');
  });

  it('writes the Inbox number only when it is known, never 0 for unknown', () => {
    render({ inbox: 4 });
    expect(document.querySelector('nav[aria-label="Bagian, menu bawah"]')?.textContent).toContain('Inbox (4)');
    render({ inbox: 0 });
    expect(document.querySelector('nav[aria-label="Bagian, menu bawah"]')?.textContent).toContain('Inbox (0)');
    render({ inbox: null });
    const bar = document.querySelector('nav[aria-label="Bagian, menu bawah"]')?.textContent ?? '';
    expect(bar).toContain('Inbox');
    expect(bar).not.toContain('(');
  });

  it('lights the bottom button of the page, and none for Pemasaran', () => {
    render({ path: '/asisten/x' });
    expect(current('Bagian, menu bawah')).toEqual(['Tanya']);
    render({ path: '/konten' });
    expect(current('Bagian, menu bawah')).toEqual([]);
    expect(current('Bagian,')).toEqual(expect.arrayContaining(['Pemasaran']));
  });

  it('puts a back arrow in the phone header on a detail page, the mark otherwise', () => {
    render({ back: { href: '/liga', label: 'Semua depot' } });
    expect(document.querySelector('a[aria-label="Semua depot"]')?.getAttribute('href')).toBe('/liga');
    expect(document.querySelectorAll('img[src="/brand/hydromart-mark.png"]').length).toBe(0);
    render();
    expect(document.querySelectorAll('img[src="/brand/hydromart-mark.png"]').length).toBe(1);
  });

  it('shows the role and sample chips only when asked', () => {
    render();
    expect(document.body.textContent).not.toContain('Dilihat sebagai');
    expect(document.body.textContent).not.toContain('Data contoh');
    render({ showRole: true, sample: true });
    expect(document.body.textContent).toContain('Dilihat sebagai Direktur');
    expect(document.body.textContent).toContain('Data contoh');
  });
});

describe('Shell and /api/nav-state', () => {
  async function asked(props: Partial<React.ComponentProps<typeof Shell>>): Promise<string[]> {
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const calls: string[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async (u: RequestInfo | URL) => {
      calls.push(String(u));
      return new Response(JSON.stringify({ role: null, crm: null, inbox: null }), { status: 200 });
    }) as typeof fetch;
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => {
        root.render(
          <Shell title="Kit" flags={FLAGS} path="/kit" now={Date.parse('2026-11-18T03:00:00Z')} {...props}>
            <p>isi</p>
          </Shell>,
        );
      });
    } finally {
      await act(async () => root.unmount());
      globalThis.fetch = real;
    }
    return calls;
  }

  it('a sample page (the public kit, no session) never asks it, so no 401 lands in the console', async () => {
    expect(await asked({ sample: true })).toEqual([]);
  });

  it('a signed-in page that knows nothing yet asks it once', async () => {
    expect(await asked({})).toEqual(['/api/nav-state']);
  });
});
