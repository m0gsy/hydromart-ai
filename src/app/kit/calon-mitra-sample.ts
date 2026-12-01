// The kit's Calon mitra board (Desain Akrab page 14): made-up cards in the shape the live board builds, so the same views draw both.
import type { ProspectStage } from '@/generated/prisma/client';
import { moveOptions, type Card } from '@/lib/crm/board';

import type { Column, LostRow } from '../calon-mitra/views';

const TODAY = '2026-11-18';

function card(stage: ProspectStage, over: Partial<Card> & Pick<Card, 'id' | 'name' | 'city'>, handedOn: string | null = null): Card {
  return {
    stage,
    group: 'Iklan',
    referralCode: null,
    pic: 'Dimas',
    ago: '2 jam lalu',
    phone: '0813 •••• 2290',
    slaLate: false,
    duplicate: null,
    score: { label: 'WARM', value: 55, deferred: false },
    reasons: [],
    next: 'Telepon hari ini',
    cooling: null,
    won: null,
    moves: moveOptions(stage, handedOn, TODAY),
    ...over,
  };
}

const NEW: Card[] = [
  card('NEW', {
    id: 'cm-1',
    name: 'Ibu Sri Wahyuni',
    city: 'Cikarang',
    score: { label: 'WARM', value: 55, deferred: false },
    reasons: ['rencana mulai 1 s.d. 3 bulan', 'lokasi sewa', 'belum punya lokasi'],
    next: 'Kontak pertama sebelum 11.30 (SLA 2 jam)',
  }),
  card('NEW', {
    id: 'cm-2',
    name: 'Bpk. Agus Pranoto',
    city: 'Depok',
    group: 'WhatsApp',
    pic: null,
    ago: '5 jam lalu',
    phone: '0857 •••• 1034',
    slaLate: true,
    score: { label: 'COLD', value: 20, deferred: false },
    reasons: ['kisaran modal belum diisi', 'belum punya lokasi'],
    next: 'Lewat SLA 3 jam.',
  }),
  card('NEW', {
    id: 'cm-3',
    name: 'Ibu Lestari',
    city: 'Karawang',
    phone: '0812 •••• 4471',
    duplicate: { name: 'L. Lestari', stage: 'CONSULTATION', newer: true },
    score: { label: null, value: null, deferred: true },
    reasons: ['skor ditunda: nomor sama dengan lead lain'],
    next: 'Gabungkan dengan lead di Konsultasi',
  }),
];

export const CM_COLUMNS: Column[] = [
  { stage: 'NEW', count: NEW.length, cards: NEW },
  {
    stage: 'CONTACTED',
    count: 2,
    cards: [
      card('CONTACTED', { id: 'cm-4', name: 'Bpk. Yusuf Hamdani', city: 'Bogor', group: 'Pameran', ago: '3 hari lalu', reasons: ['minta rincian paket', 'lokasi sewa'], next: 'Kirim daftar pertanyaan kualifikasi, Kam 19 Nov' }),
      card('CONTACTED', {
        id: 'cm-12',
        name: 'Ibu Ratna Sari',
        city: 'Bekasi Barat',
        group: 'Referral (kode mitra)',
        referralCode: 'HM-0412',
        pic: 'Sinta',
        ago: '2 hari lalu',
        phone: '0811 •••• 5508',
        score: { label: 'HOT', value: 80, deferred: false },
        reasons: ['direferensikan mitra aktif', 'lokasi milik sendiri', 'rencana mulai 1 s.d. 3 bulan'],
        next: 'Telepon ulang 14.00 hari ini',
      }),
    ],
  },
  {
    stage: 'QUALIFIED',
    count: 1,
    cards: [
      card('QUALIFIED', {
        id: 'cm-5',
        name: 'Ibu Dewi Kartika',
        city: 'Tangerang Selatan',
        group: 'Referral (kode mitra)',
        referralCode: 'HM-0187',
        score: { label: 'HOT', value: 82, deferred: false },
        reasons: ['modal sesuai paket', 'lokasi milik sendiri'],
        next: 'Jadwalkan konsultasi minggu ini',
      }),
    ],
  },
  {
    stage: 'CONSULTATION',
    count: 2,
    cards: [
      card('CONSULTATION', { id: 'cm-6', name: 'Bpk. Hendra Gunawan', city: 'Cileungsi', group: 'WhatsApp', reasons: ['Cileungsi peringkat 1 wilayah peluang', 'modal belum dikonfirmasi'], next: 'Survei lokasi Sab 21 Nov' }),
      card('CONSULTATION', {
        id: 'cm-13',
        name: 'L. Lestari',
        city: 'Karawang',
        ago: '9 hari lalu',
        phone: '0812 •••• 4471',
        // The older record of the pair keeps its own score.
        duplicate: { name: 'Ibu Lestari', stage: 'NEW', newer: false },
        reasons: ['survei lokasi terjadwal', 'modal belum dikonfirmasi'],
        next: 'Survei lokasi Sab 21 Nov',
      }),
    ],
  },
  {
    stage: 'PRESENTATION',
    count: 1,
    cards: [
      card(
        'PRESENTATION',
        {
          id: 'cm-7',
          name: 'Bpk. Rahmat Hidayat',
          city: 'Bekasi Utara',
          group: 'Referral (kode mitra)',
          referralCode: 'HM-0187',
          score: { label: 'HOT', value: 78, deferred: false },
          reasons: ['prospektus diterima', 'pertanyaan aktif 2 hari terakhir'],
          next: 'Jawab pertanyaan prospektus',
          cooling: 'Prospektus diserahkan 12 Nov. Boleh tanda tangan mulai 26 Nov.',
        },
        '2026-11-12',
      ),
    ],
  },
  {
    stage: 'NEGOTIATION',
    count: 2,
    cards: [
      card(
        'NEGOTIATION',
        {
          id: 'cm-14',
          name: 'Ibu Fitri Anggraini',
          city: 'Jatibening',
          group: 'WhatsApp',
          pic: 'Sinta',
          ago: '16 hari lalu',
          phone: '0813 •••• 8854',
          reasons: ['membandingkan 2 lokasi', 'modal sesuai paket'],
          next: 'Bahas lokasi kedua, Sen 23 Nov',
          cooling: 'Prospektus diserahkan 9 Nov. Boleh tanda tangan mulai 23 Nov.',
        },
        '2026-11-09',
      ),
      card(
        'NEGOTIATION',
        {
          id: 'cm-8',
          name: 'Bpk. Bambang Sutrisno',
          city: 'Cibitung',
          group: 'Pameran',
          score: { label: 'HOT', value: 85, deferred: false },
          reasons: ['masa 14 hari selesai hari ini', 'lokasi lolos survei'],
          next: 'Tanda tangan perjanjian, Kam 19 Nov 10.00',
          cooling: 'Prospektus diserahkan 4 Nov. Boleh tanda tangan mulai hari ini, 18 Nov.',
        },
        '2026-11-04',
      ),
    ],
  },
  {
    stage: 'WON',
    count: 1,
    cards: [
      card('WON', {
        id: 'cm-9',
        name: 'Bpk. Joko Santoso',
        city: 'Bekasi Timur',
        group: 'Referral (kode mitra)',
        referralCode: 'HM-0098',
        score: { label: null, value: null, deferred: false },
        next: 'Menunggu pembayaran biaya waralaba',
        won: 'Menang 10 Nov, menunggu pembayaran biaya waralaba',
      }),
    ],
  },
  { stage: 'ONBOARDING', count: 0, cards: [] },
];

export const CM_LOST: LostRow[] = [
  { id: 'cm-10', name: 'Ibu Maya Puspita', city: 'Bogor', group: 'Iklan', lostDay: '12 Nov', reason: 'modal belum siap' },
  { id: 'cm-11', name: 'Bpk. Andi Saputra', city: 'Depok', group: 'Pameran', lostDay: '6 Nov', reason: 'lokasi tidak lolos survei' },
];
