import { readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

import { activeSub, barFor, barOf, isUtility, matches, navFor, NO_FLAGS, tabOf, tabRoutes, type NavFlags } from './nav';

const APP = join(__dirname, '..', 'app');
function pages(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return pages(full);
    return name === 'page.tsx' ? ['/' + relative(APP, dir).split(sep).join('/')] : [];
  });
}
const ALL: NavFlags = { wa2: true, attribution: true, booking: true, upsell: true, video: true, gbp: true, invoices: true, crm: 'full' };
const labels = (f: NavFlags) => navFor(f).map((t) => t.label);

describe('nav map', () => {
  const routes = pages(APP).map((r) => (r === '/.' ? '/' : r));

  it('finds the pages it should hold to the map', () => {
    expect(routes.length).toBeGreaterThan(60);
    expect(routes).toContain('/');
  });

  it('puts every page in exactly one tab, except the listed utility and public pages', () => {
    for (const route of routes) {
      const owners = tabRoutes().filter((t) => matches(t.route, route));
      const utility = isUtility(route);
      expect(owners.length + (utility ? 1 : 0), route).toBe(1);
    }
  });

  it('has no route pattern that no page sits under (a stale entry)', () => {
    // /cari and /ringkasan/catatan are not built yet and are not in the map; every other pattern must match a page.
    for (const { route } of tabRoutes()) expect(routes.some((r) => matches(route, r)), route).toBe(true);
  });

  it('lights the tab of a path', () => {
    expect(tabOf('/')).toBe('ringkasan');
    expect(tabOf('/kit')).toBe('ringkasan');
    expect(tabOf('/liga')).toBe('depot');
    expect(tabOf('/depot/abc')).toBe('depot');
    expect(tabOf('/dokumen/invoice/1')).toBe('mitra');
    expect(tabOf('/calon-mitra/xyz/penawaran')).toBe('mitra');
    expect(tabOf('/cs/5')).toBe('inbox');
    expect(tabOf('/briefing')).toBe('tim-ai');
    expect(tabOf('/asisten/supervisor')).toBe('tim-ai');
    expect(tabOf('/wilayah')).toBe('pemasaran');
    expect(tabOf('/iklan/1')).toBe('pemasaran');
    expect(tabOf('/kelola-situs/statistik')).toBe('situs');
    expect(tabOf('/minta-akses')).toBeNull();
    expect(tabOf('/calon-mitra-lain')).toBeNull();
  });

  it('lights the bottom button of a path; Pemasaran and Situs light none', () => {
    expect(barOf('/')).toBe('beranda');
    expect(barOf('/liga')).toBe('beranda');
    expect(barOf('/depot/abc')).toBe('beranda');
    expect(barOf('/calon-mitra/ringkasan')).toBe('mitra');
    expect(barOf('/dokumen/templat')).toBe('mitra');
    expect(barOf('/inbox')).toBe('inbox');
    expect(barOf('/cs')).toBe('inbox');
    expect(barOf('/briefing')).toBe('tim-ai');
    expect(barOf('/tim-ai/x')).toBe('tim-ai');
    expect(barOf('/asisten')).toBe('tanya');
    for (const p of ['/konten', '/video', '/klaim', '/iklan', '/reputasi', '/wilayah', '/data-pasar/asumsi', '/pesaing', '/kelola-situs', '/kit']) expect(barOf(p), p).toBeNull();
  });

  it('lights the longest matching sub-page', () => {
    const mitra = navFor(ALL).find((t) => t.id === 'mitra')!;
    expect(activeSub(mitra, '/calon-mitra')).toBe('/calon-mitra');
    expect(activeSub(mitra, '/calon-mitra/baru')).toBe('/calon-mitra');
    expect(activeSub(mitra, '/calon-mitra/ringkasan')).toBe('/calon-mitra/ringkasan');
    expect(activeSub(mitra, '/dokumen/rekening/3')).toBe('/dokumen/invoice');
  });
});

describe('what a reader sees', () => {
  it('hides Calon mitra (tab, sub-pages, bottom button) unless the CRM lets the reader in', () => {
    expect(labels({ ...ALL, crm: 'none' })).not.toContain('Calon mitra');
    expect(barFor({ ...ALL, crm: 'none' }).map((b) => b.label)).toEqual(['Beranda', 'Inbox', 'Tim AI', 'Tanya']);
    expect(labels(ALL)).toEqual(['Ringkasan', 'Depot', 'Calon mitra', 'Inbox', 'Tim AI', 'Pemasaran', 'Situs']);
    expect(barFor(ALL).map((b) => b.label)).toEqual(['Beranda', 'Mitra', 'Inbox', 'Tim AI', 'Tanya']);
  });

  it('gives an aggregate-only reader no name, phone or write pages', () => {
    const subs = navFor({ ...ALL, crm: 'aggregate' }).find((t) => t.id === 'mitra')!.subs.map((s) => s.label);
    expect(subs).toEqual(['Ringkasan', 'Sumber', 'Laporan', 'WhatsApp', 'Mitra aktif']);
  });

  it('hides what its flag switches off', () => {
    const subsOf = (f: NavFlags, id: string) => navFor(f).find((t) => t.id === id)!.subs.map((s) => s.label);
    expect(subsOf(ALL, 'inbox')).toContain('Inbox CS');
    expect(subsOf({ ...ALL, wa2: false }, 'inbox')).toEqual(['Persetujuan']);
    expect(subsOf(ALL, 'pemasaran')).toContain('Iklan');
    expect(subsOf({ ...ALL, attribution: false }, 'pemasaran')).not.toContain('Iklan');
    expect(subsOf({ ...ALL, attribution: false }, 'mitra')).not.toContain('Kode referral');
    expect(subsOf({ ...ALL, booking: false }, 'mitra')).not.toContain('Jadwal');
    expect(subsOf({ ...ALL, upsell: false }, 'mitra')).not.toContain('Mitra aktif');
    // Their pages answer 404 while the switch is off, so the menu never offers them then.
    expect(subsOf(ALL, 'pemasaran')).toEqual(expect.arrayContaining(['Video', 'Reputasi']));
    expect(subsOf({ ...ALL, video: false }, 'pemasaran')).not.toContain('Video');
    expect(subsOf({ ...ALL, gbp: false }, 'pemasaran')).not.toContain('Reputasi');
    expect(subsOf(ALL, 'mitra')).toContain('Dokumen');
    expect(subsOf({ ...ALL, invoices: false }, 'mitra')).not.toContain('Dokumen');
  });

  it('keeps the tab of a hidden page: a flag hides a link, not where a page belongs', () => {
    expect(tabOf('/iklan')).toBe('pemasaran');
    expect(labels(NO_FLAGS)).toEqual(['Ringkasan', 'Depot', 'Inbox', 'Tim AI', 'Pemasaran', 'Situs']);
  });
});
