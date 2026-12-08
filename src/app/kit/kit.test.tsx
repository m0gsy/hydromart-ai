// @vitest-environment jsdom
import axe from 'axe-core';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { canApprove, type RuleCheck } from '@/components/approval';
import { STATES, STATUS_CHIPS } from '@/components/data-state';

import KitPage from './page';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => undefined }) }));

beforeAll(() => {
  // What the root layout adds around every page.
  document.documentElement.lang = 'id';
  document.title = 'Kit desain | HYDROMART AI';
  document.body.innerHTML = renderToStaticMarkup(<KitPage />);
});

describe('/kit', () => {
it('draws the Tim AI list with the registry agents as the migrations seed them, ordered by what needs a check first, and none that does not exist', () => {    const list = document.querySelector('ul[aria-label="Daftar agen"]');    const names = [...(list?.querySelectorAll(':scope > li h3') ?? [])].map((h) => h.textContent);    expect(names.slice(0, 15)).toEqual(['Penjadwal Konsultasi', 'Iklan', 'Tindak Lanjut', 'Konten', 'Kepala Tim', 'Riset Pasar', 'Penerima Lead', 'Layanan Pelanggan', 'Reputasi', 'Asisten CS', 'Asisten Sales', 'Keuangan', 'Stok Depot', 'SDM dan Operasional', 'Kepatuhan']);    const text = document.querySelector('#layar')?.textContent ?? '';    for (const gone of ['Follow-up', 'Penagihan', 'Account Manager', 'agen Proposal']) expect(text, gone).not.toContain(gone);    expect(text).toContain('Belum dibangun');  });
  it('shows the 10 data components in the seven states, in the kit order', () => {
    const rows = [...document.querySelectorAll('[data-kit-component]')];
    expect(rows.length).toBe(10);
    for (const row of rows) {
      const shown = [...row.querySelectorAll('figure[data-state]')].map((cell) => cell.getAttribute('data-state'));
      expect(shown, row.getAttribute('data-kit-component') ?? '').toEqual(STATES.map((s) => s.id));
    }
    // The states are written as the PDF writes them.
    const text = document.querySelector('#komponen-data')?.textContent ?? '';
    for (const t of ['Sedang dimuat', 'Belum ada data, bukan nol', 'Data per 08.55 WIB, basi 35 menit', 'Muat ulang', 'Disembunyikan demi privasi', 'Akses ditolak untuk peran Sales', 'Minta akses', 'Belum lengkap, 9 dari 10 depot']) {
      expect(text, t).toContain(t);
    }
    expect(document.querySelector('#komponen-data a[href="/minta-akses"]')).not.toBeNull();
  });

  it('shows the 12 status chips and the domain chips', () => {
    const chips = [...document.querySelectorAll('[aria-label="Dua belas chip status"] li')].map((li) => li.textContent);
    expect(chips).toEqual(STATUS_CHIPS.map(([, text]) => text));
    expect(chips.length).toBe(12);
    // Every chip carries an icon next to its text, never colour alone.
    for (const li of document.querySelectorAll('#chip li')) expect(li.querySelector('svg'), li.textContent ?? '').not.toBeNull();
    expect(document.querySelector('[aria-label="Chip domain"]')?.textContent).toContain('Lewat SLA kontak pertama');
  });

  it('shows the AI components with their own states, the regions, the subtitle and the frames', () => {
    const leads = document.querySelector('#lead')?.textContent ?? '';
    for (const t of ['Skor AI: Panas', 'Skor AI: Hangat', 'Skor AI: Dingin', 'Skor ditunda', 'Alasan skor']) expect(leads, t).toContain(t);
    expect(document.querySelectorAll('#lead h3').length).toBe(4 + 1);
    const states = [...document.querySelectorAll('#saran figure[data-suggestion]')].map((f) => f.getAttribute('data-suggestion'));
    expect(states).toEqual(['Baru', 'Diterima', 'Diabaikan', 'Data belum cukup']);
    const saran = document.querySelector('#saran')?.textContent ?? '';
    for (const t of ['Saran AI, bukan keputusan', 'Terima', 'Abaikan', 'Diterima Dimas 09.12, jadi tugas', 'Diabaikan Sinta 08.50: sudah ditelepon']) expect(saran, t).toContain(t);
    expect(document.querySelector('#wilayah')?.textContent).toContain('2.400 galon per hari');
    expect(document.querySelector('#wilayah')?.textContent).toContain('Data belum cukup');
    expect(document.querySelector('#subtitle')?.textContent).toContain('86%');
    expect(document.querySelector('#penutup')?.textContent).toContain('Contoh ini belum lolos: nomor STPW kosong');
    expect(document.querySelector('#penutup')?.textContent).toContain('PT Indowater Air Minum. STPW [NOMOR STPW]');
    expect(document.querySelector('#penutup')?.textContent).toContain('PT Indowater Air Minum. STPW: [NOMOR STPW BELUM DIISI]');
    expect(document.querySelector('#frame-169')).not.toBeNull();
    // No frame draws an AI label (owner, 8 Dec 2026): the platform's own label goes on at upload. Closing x3 (spec, passing,
    // failing), subtitle preview, 16:9, plus the screens' frames.
    const frames = document.querySelectorAll('[role="img"][aria-label^="Frame"]');
    expect(frames.length).toBeGreaterThan(5);
    for (const frame of frames) {
      expect(frame.textContent, frame.getAttribute('aria-label') ?? '').not.toContain('Dibuat dengan AI');
      expect(frame.getAttribute('aria-label')).not.toContain('Dibuat dengan AI');
    }
  });

  // axe-core on the page as served, every component and both screens at both widths. jsdom has
  // no layout and loads no stylesheet, so contrast and target size cannot be measured here:
  // the Lighthouse step of CI's `image` job measures them on the running image. Seconds of CPU on
  // a page this long: beside the other test files it ran past vitest's 5 s default.
  it('has nothing axe-core reports', { timeout: 30_000 }, async () => {
    const { violations, passes } = await axe.run(document, {
      rules: { 'color-contrast': { enabled: false }, 'target-size': { enabled: false } },
    });
    const found = violations.map((v) => `${v.id} (${v.nodes.length}): ${v.help} ${v.nodes[0]?.target.join(' ')}`);
    expect(found).toEqual([]);
    // A run that checked nothing would also find nothing.
    expect(passes.length).toBeGreaterThan(10);
  });

  it('opens with the identity sections of the Akrab kit, computed from the tokens', () => {
    const headings = [...document.querySelectorAll('h2')].map((h) => h.textContent);
    for (const h of ['Bagaimana logo dipakai?', 'Warna apa untuk apa?', 'Ukuran huruf berapa?', 'Jarak', 'Bentuk dan sentuhan', 'Ikon', 'Tombol, saklar, menu bawah', 'Cara menulis']) {
      expect(headings, h).toContain(h);
    }
    // Three logo forms plus the shell's own two logos, and the dashed partner slot.
    expect(document.querySelectorAll('#logo img[alt="HYDROMART"]').length).toBe(3);
    expect(document.querySelector('#logo')?.textContent).toContain('logo mitra');
    // Contrast is computed, not typed: ink on white is 18,2:1 and on the page background 16,5:1.
    expect(document.querySelector('#warna')?.textContent).toContain('ink #10161f');
    expect(document.querySelector('#warna')?.textContent).toContain('Kontras di putih 18,2:1, di latar 16,5:1');
    expect(document.querySelector('#warna li')?.textContent).toContain('data (brand) #0066cc');
    expect(document.querySelector('#warna')?.textContent).toContain('Latar info dan saran AI');
    expect(document.querySelectorAll('#ikon li').length).toBe(16);
    expect(document.querySelector('#menulis')?.textContent).toContain('Belum ada data, bukan nol');
    expect(document.body.textContent).toContain('Semua angka dan nama adalah data contoh.');
  });

  it('shows the Calon mitra board with the PDF page 14 texts at both widths', () => {
    const board = [...document.querySelectorAll('div[id="tahap-WON"]')];
    // Desktop and phone preview each: the same composition twice.
    expect(board.length).toBe(2);
    const text = document.body.textContent ?? '';
    for (const t of [
      'Calon mitra waralaba',
      'Dari sumber mana lead datang, berapa biayanya?',
      'Kecamatan mana yang paling berpeluang?',
      '1. Cileungsi, Kab. Bogor',
      'Depot terdekat 7,8 km. Lead aktif: 1',
      'Data belum cukup',
      'Apakah lead baru dikontak tepat waktu?',
      'Di tahap mana setiap calon mitra?',
      'Tanda tangan perjanjian hanya setelah 14 hari sejak prospektus diserahkan. Tahap Closing terkunci sebelum itu.',
      'Lead Baru',
      'Presentasi & prospektus diserahkan',
      'Menang 10 Nov, menunggu pembayaran biaya waralaba',
      'Belum ada mitra di tahap ini. Mitra masuk Onboarding setelah biaya waralaba dibayar.',
      'Lewat SLA kontak pertama',
      'Kemungkinan duplikat',
      'Nomor sama dengan Ibu Lestari (Lead Baru)',
      'Ibu Ratna Sari',
      'Ibu Fitri Anggraini',
      'Lengkap',
      'Nomor sama dengan L. Lestari (Konsultasi)',
      'Lead mana yang kalah, dan kenapa?',
    ]) expect(text, t).toContain(t);
    // AI-AK8a: the counter and the three suggestion cards of the PDF's sample facts.
    for (const t of ['Saran AI menunggu', 'Tugaskan ke Dimas (beban paling kecil)', 'Dasar: Lewat SLA kontak pertama 3 jam; beban Dimas: 4 lead', 'Kirim draf perjanjian', 'Masa 14 hari selesai 18 Nov; survei lokasi terverifikasi 16 Nov', 'Undang ke konsultasi tatap muka minggu ini']) expect(text, t).toContain(t);
    expect(text).toContain('Riset B2B (badan usaha)');
    expect(text).toContain('Lead Baru (4)');
    expect(text).toContain('Closing (1)');
  });

  it('shows the shell with Ringkasan active and the sample chip', () => {
    expect(document.querySelector('nav[aria-label="Bagian"] [aria-current="page"]')?.textContent?.trim()).toBe('Ringkasan');
    expect(document.querySelector('header')?.textContent).toContain('Ringkasan');
    expect(document.body.textContent).toContain('Data contoh');
  });

  it('draws the inbox as PDF page 11 writes it, from the components of /inbox', () => {
    const text = document.querySelector('#inbox')?.textContent ?? document.body.textContent ?? '';
    for (const t of ['Inbox persetujuan', '3 permintaan menunggu Anda. Yang tertua dari 17 Nov 16.40.', 'Menunggu Anda, 3', 'Semua, 4', 'Setujui draft video franchise 15 detik?', 'Dari mana angka di video ini?', '5 lolos, 2 cek manual, 1 belum lolos.', 'Belum bisa disetujui: 1 butir aturan iklan belum lolos', 'Minta revisi', '4 permintaan di inbox']) {
      expect(text, t).toContain(t);
    }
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
    expect(canApprove([pass], new Set())).toBe(true);
    expect(canApprove([pass, manual], new Set())).toBe(false);
    expect(canApprove([pass, manual], new Set([1]))).toBe(true);
    expect(canApprove([pass, manual, fail], new Set([1]))).toBe(false);
  });

  it('counts each manual check on its own: one tick never stands for two', () => {
    const second: RuleCheck = { result: 'manual', text: 'd' };
    expect(canApprove([manual, pass, second], new Set([0]))).toBe(false);
    expect(canApprove([manual, pass, second], new Set([2]))).toBe(false);
    expect(canApprove([manual, pass, second], new Set([0, 2]))).toBe(true);
  });
});
