// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

import DaftarMitraPage from './page';
import TerimaKasihPage from './terima-kasih/page';

const ENV = { LEAD_FORM_LEGAL_ENTITY_ID: '33333333-4444-4555-8666-777777777777', LEAD_FORM_SECRET: 's'.repeat(40), HYDROMART_WEB_URL: 'https://hydromart.example' };
const show = (node: React.ReactNode) => {
  document.body.innerHTML = renderToStaticMarkup(<>{node}</>);
  return document.body.textContent ?? '';
};
beforeEach(() => {
  for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v);
  vi.stubEnv('LEAD_FORM_WA_NUMBER', '');
});

describe('/daftar-mitra', () => {
  it('says the form is not open until the owner sets it', () => {
    vi.stubEnv('LEAD_FORM_SECRET', '');
    expect(show(DaftarMitraPage())).toContain('Formulir belum dibuka');
    expect(document.querySelector('form')).toBeNull();
  });
  it('renders the fields and labels, a consent checkbox that is not ticked, and a honeypot nobody can focus', () => {
    const text = show(DaftarMitraPage());
    for (const label of ['Nama lengkap', 'Nomor HP / WhatsApp', 'Kota', 'Provinsi', 'Perkiraan dana yang Anda siapkan', 'Lokasi usaha', 'Rencana mulai']) expect(text).toContain(label);
    const consent = document.querySelector('input[name="consent"]') as HTMLInputElement;
    expect(consent.type).toBe('checkbox');
    expect(consent.hasAttribute('checked')).toBe(false);
    const trap = document.querySelector('input[name="kantor_url"]')!;
    expect(trap.getAttribute('tabindex')).toBe('-1');
    expect(trap.closest('[aria-hidden="true"]')).not.toBeNull();
    expect(document.querySelector('a[href="https://hydromart.example/kebijakan-privasi"]')).not.toBeNull();
  });
});

describe('/daftar-mitra/terima-kasih', () => {
  it('has no WhatsApp button without a number', () => {
    expect(show(TerimaKasihPage())).toContain('Terima kasih, data Anda sudah kami terima.');
    expect(document.querySelector('a')).toBeNull();
  });
  it('links to the number with a fixed greeting and nothing about the person', () => {
    vi.stubEnv('LEAD_FORM_WA_NUMBER', '+62 812-0000-1111');
    show(TerimaKasihPage());
    const a = document.querySelector('a')!;
    expect(a.getAttribute('href')).toBe('https://wa.me/6281200001111?text=Halo%20Hydromart%2C%20saya%20baru%20mengisi%20formulir%20calon%20mitra.');
    expect(a.getAttribute('rel')).toBe('noopener noreferrer');
    expect(a.getAttribute('target')).toBe('_blank');
  });
});
