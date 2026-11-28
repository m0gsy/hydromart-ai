import type { CapitalRange, LocationOwnership, StartPlan } from '@/generated/prisma/client';
import { OWNERSHIP, START_PLAN } from '@/lib/crm/labels';

/**
 * SA-2: every Indonesian text number 3 (the Sales line) sends from the fixed qualification flow, as
 * a constant, so the owner can read the exact words (copy.test.ts snapshots them). No emoji, no
 * price, no promise, "calon mitra". The greeting IS the consent text for storing the answers and
 * being answered by Sales: it is pinned to SALES_CONSENT_VERSION by a hash in copy.test.ts.
 */
export const SALES_CONSENT_VERSION = '2026-11-28';
/** The source stored with a phone's consent when the person said Boleh to marketing messages. */
export const SALES_CONSENT_SOURCE = 'WA_NOMOR_3';

export const SALES_COPY = {
  greeting:
    'Halo, ini WhatsApp resmi Hydromart untuk calon mitra waralaba. Supaya Sales bisa membantu, kami perlu menyimpan namamu, kotamu, dan jawabanmu di sini untuk menghubungimu soal kemitraan, sesuai Kebijakan Privasi Hydromart. Pilih Lanjut jika setuju. Kamu bisa menarik persetujuan kapan saja dengan membalas STOP.',
  greetingButtons: { go: 'Lanjut', no: 'Berhenti' },
  askName: 'Siapa nama lengkapmu?',
  askCity: 'Di kota atau kabupaten mana kamu berencana membuka depot?',
  askCapital: 'Berapa kisaran dana yang kamu siapkan? Ini hanya untuk membantu Sales memahami kebutuhanmu, bukan penawaran.',
  askCapitalButton: 'Pilih dana',
  askLocation: 'Apakah kamu sudah punya lokasi usaha?',
  askStart: 'Kapan kamu berencana mulai?',
  askStartButton: 'Pilih waktu',
  askMarketing:
    'Boleh kami kabari kamu lewat WhatsApp ini tentang kemitraan, termasuk saat obrolan ini sudah lama berhenti? Balas STOP kapan saja untuk berhenti.',
  marketingButtons: { yes: 'Boleh', no: 'Tidak usah' },
  doneInHours: 'Terima kasih, datamu sudah kami catat. Tim Sales Hydromart akan membalas sebentar lagi di sini.',
  doneOutside: 'Terima kasih, datamu sudah kami catat. Tim Sales membalas di jam kerja, Senin sampai Sabtu pukul 08.00 sampai 17.00 WIB.',
  notUnderstood: 'Maaf, aku belum paham. Pilih salah satu pilihan di atas, atau ketik MENU untuk mengulang.',
  secondStrike: 'Kami sambungkan ke tim Sales supaya kamu dibantu langsung.',
  declined: 'Baik, tidak ada data yang kami simpan. Kamu bisa menulis lagi kapan saja.',
  stopped: 'Kamu tidak akan menerima pesan lanjutan dari Hydromart lagi. Kalau berubah pikiran, ketik MULAI.',
  resumed: 'Oke, kami akan menghubungimu lagi soal kemitraan.',
  unsupported: 'Kami baru bisa membaca pesan teks. Tim Sales akan melihat pesanmu.',
  tooMany: 'Terlalu banyak pesan. Tim Sales akan membalas.',
  // SA-5: the sequences' texts inside the 24-hour window (outside it the SALES templates go). No figure, no promise; each says how to stop.
  nudge: 'Kamu belum selesai mengisi data. Balas pesan ini untuk melanjutkan, atau ketik MENU untuk mengulang. Balas STOP untuk berhenti.',
  followUp: 'Halo, ini Hydromart. Kalau kamu masih tertarik dengan kemitraan waralaba, balas pesan ini dan tim Sales akan membantu. Balas STOP untuk berhenti.',
  proposal: 'Halo, ini Hydromart. Prospektus kemitraan sudah kamu terima. Ada bagian yang ingin ditanyakan? Balas pesan ini, tim Sales siap membantu. Balas STOP untuk berhenti.',
  // SA-6: booking a talk with Sales ({tanggal} and {jam} are filled by `fillWhen`).
  bookOffer: 'Pilih jadwal ngobrol dengan Sales:',
  bookOfferButton: 'Pilih jadwal',
  bookMore: 'Lihat lainnya',
  bookScheduleButton: 'Jadwalkan',
  bookSchedulePrompt: 'Mau ngobrol langsung dengan Sales? Pilih Jadwalkan, atau ketik JADWAL kapan saja.',
  bookTaken: 'Jadwal itu baru saja diambil, pilih yang lain.',
  bookNoSlots: 'Belum ada jadwal kosong. Sales akan menghubungimu untuk menentukan waktu.',
  bookConfirmed: 'Jadwal ngobrol dengan Sales sudah dikonfirmasi: {tanggal} pukul {jam} WIB. Balas BATAL jika perlu membatalkan.',
  bookAlready: 'Kamu sudah punya jadwal ngobrol dengan Sales: {tanggal} pukul {jam} WIB. Balas BATAL untuk membatalkannya dulu.',
  bookCancelled: 'Jadwal dibatalkan. Ketik JADWAL untuk memilih lagi.',
  bookNone: 'Kamu belum punya jadwal ngobrol dengan Sales. Ketik JADWAL untuk memilih.',
  bookLink: 'Lihat semua jadwal di sini (berlaku 7 hari): {tautan}',
  bookReminder: 'Pengingat: ngobrol dengan Sales Hydromart {tanggal} pukul {jam} WIB. Balas BATAL jika tidak bisa hadir.',
} as const;

/**
 * The capital choices as list rows. Meta caps a row title at 24 characters, so these are the short
 * forms of the CAPITAL labels (src/lib/crm/labels.ts); the value stored is the enum, never the words.
 */
export const CAPITAL_ROWS: Record<Exclude<CapitalRange, 'UNKNOWN'>, string> = {
  UNDER_100M: 'Di bawah Rp100 juta',
  R100_250M: 'Rp100 - 250 juta',
  R250_500M: 'Rp250 - 500 juta',
  R500M_1B: 'Rp500 juta - 1 miliar',
  OVER_1B: 'Di atas Rp1 miliar',
};
/** Three buttons: the OWNERSHIP labels without "unknown". */
export const LOCATION_BUTTONS: Record<Exclude<LocationOwnership, 'UNKNOWN'>, string> = { OWNED: OWNERSHIP.OWNED, RENTED: OWNERSHIP.RENTED, NONE: OWNERSHIP.NONE };
/** The START_PLAN labels as list rows (all fit 24 characters). */
export const START_ROWS: Record<StartPlan, string> = START_PLAN;

/** Puts a date label and a clock label into a booking text (the `{tanggal}` and `{jam}` of SALES_COPY). */
export const fillWhen = (text: string, tanggal: string, jam: string): string => text.replace('{tanggal}', tanggal).replace('{jam}', jam);
