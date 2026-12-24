import { CS_ESCALATE_MINUTES, CS_REMIND_MINUTES } from './sla';

/** AI-11: the pure rules of the CS screens (masking, the queue's age chip, the reply check, the fixed result texts). */

export const TABS = ['menunggu', 'saya', 'semua', 'selesai'] as const;
export type Tab = (typeof TABS)[number];
export const TAB_LABEL: Record<Tab, string> = { menunggu: 'Menunggu', saya: 'Saya', semua: 'Semua terbuka', selesai: 'Selesai (30 hari)' };
export const isTab = (v: unknown): v is Tab => typeof v === 'string' && (TABS as readonly string[]).includes(v);

/** `6281234567890` -> `+62 8xx-xxxx-7890`: a list never shows more than the last four digits. */
export function maskPhone(phone: string): string {
  const last4 = phone.slice(-4);
  return phone.startsWith('62') && phone.length >= 10 ? `+62 ${phone[2]}xx-xxxx-${last4}` : `xxx-xxxx-${last4}`;
}

/** The full number as staff read it: `+62 812-3456-7890`. Only after the audited reveal. */
export const showPhone = (phone: string): string => `+${phone.slice(0, 2)} ${phone.slice(2, 5)}-${phone.slice(5, 9)}-${phone.slice(9)}`;

/** The first word of the profile name a customer set in WhatsApp (personal data: lists show no more). */
export const firstWord = (name: string | null): string => (name?.trim().split(/\s+/)[0] ?? '').slice(0, 20) || 'Pelanggan';

export const preview = (body: string | null): string => {
  if (!body) return '(bukan teks)';
  const flat = body.replace(/\s+/g, ' ').trim();
  return flat.length > 60 ? `${flat.slice(0, 59)}…` : flat;
};

/** "menunggu 12 mnt" / "menunggu 2 j 5 m", in working minutes (the SLA's own clock). */
export const waitText = (minutes: number): string => `menunggu ${minutes < 120 ? `${minutes} mnt` : `${Math.floor(minutes / 60)} j ${minutes % 60} m`}`;

/** Quiet before 15 working minutes, amber from 15, the strongest chip from 60 (the two SLA limits). */
export const waitKind = (minutes: number): 'empty' | 'attention' | 'hold' => (minutes >= CS_ESCALATE_MINUTES ? 'hold' : minutes >= CS_REMIND_MINUTES ? 'attention' : 'empty');

export const REPLY_MAX = 1000;
/** A reply the person typed: trimmed, 1 to 1000 characters, no control characters except line breaks. */
export function checkReply(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw.replace(/\r\n/g, '\n').trim();
  return text.length >= 1 && text.length <= REPLY_MAX && !/[\u0000-\u0009\u000b-\u001f\u007f]/.test(text) ? text : null;
}

export const REQUEST_ID = /^[A-Za-z0-9-]{8,64}$/;
export const CLOSE_REASONS = ['RESOLVED', 'CUSTOMER_GONE', 'DUPLICATE'] as const;
export const CLOSE_LABEL: Record<(typeof CLOSE_REASONS)[number], string> = { RESOLVED: 'Selesai dibantu', CUSTOMER_GONE: 'Pelanggan tidak membalas', DUPLICATE: 'Percakapan ganda' };
/** A chat may be reopened this long after it was closed; after that a new customer message opens a new one. */
export const REOPEN_DAYS = 7;

export const ERROR = {
  NOT_ALLOWED: 'Anda tidak punya izin untuk tindakan ini.',
  NOT_READY: 'Konfigurasi WhatsApp nomor 2 belum lengkap.',
  NOT_FOUND: 'Percakapan tidak ditemukan.',
  TAKEN: 'Sudah diambil staf lain.',
  NOT_YOURS: 'Percakapan ini bukan Anda yang pegang.',
  BAD_STATE: 'Status percakapan sudah berubah. Muat ulang.',
  EMPTY: 'Tulis pesan 1 sampai 1000 karakter, tanpa karakter kontrol.',
  BAD_INPUT: 'Isian tidak valid.',
  CAP: 'Batas pesan bulan ini tercapai',
  PAUSED: 'Pengiriman WhatsApp sedang dijeda.',
  WINDOW_CLOSED: 'Jendela 24 jam sudah tertutup, pakai template',
  STOPPED: 'Pelanggan ini berhenti menerima pesan',
  PEER_STOP_UNKNOWN: 'Daftar STOP belum bisa dicek, coba lagi sebentar',
  TEMPLATE_NOT_APPROVED: 'Template belum disetujui Meta.',
  SEND_FAILED: 'Pesan belum terkirim, coba lagi',
  OFF: 'WhatsApp nomor 2 belum aktif.',
  REOPEN_EXPIRED: 'Percakapan ini sudah lebih dari 7 hari ditutup. Pesan berikutnya dari pelanggan membuka percakapan baru.',
  ALREADY_OPEN: 'Pelanggan ini sudah punya percakapan terbuka.',
  NO_NUMBER: 'Nomor ini tidak punya data di WhatsApp nomor 2.',
  ORDER_PLACING: 'Pesanan nomor ini sedang diproses. Coba lagi beberapa menit lagi.',
  // SA-3 (number 3, the Sales inbox); number 2 never raises these.
  NO_PROSPECT: 'Percakapan ini belum terhubung ke calon mitra.',
  NO_OPTIN: 'Calon mitra ini belum setuju menerima pesan promosi lewat WhatsApp.',
  FAILED: 'Tindakan gagal, coba lagi.',
  PIC_OTHER: 'Calon mitra ini sudah dipegang PIC lain; minta dialihkan.',
  NO_CAP: 'Isi batas dulu.',
} as const;
export type ErrorCode = keyof typeof ERROR;

export const DONE = {
  CLAIMED: 'Percakapan Anda ambil.',
  RELEASED: 'Percakapan kembali ke antrean.',
  TAKEN_OVER: 'Percakapan Anda ambil alih.',
  CLOSED: 'Percakapan ditutup.',
  REOPENED: 'Percakapan dibuka lagi dan masuk antrean.',
  SENT: 'Pesan dikirim.',
  QUEUED: 'Pesan antre dan akan dicoba lagi sebentar lagi.',
  TEMPLATE: 'Template dikirim.',
  CAP_SAVED: 'Batas dan tarif disimpan.',
  PAUSED: 'Semua pengiriman dijeda. Pesan masuk tetap tersimpan.',
  RESUMED: 'Pengiriman dilanjutkan.',
  TEMPLATE_MARKED: 'Status template disimpan.',
  ERASED: 'Data nomor itu dihapus: kontak, semua percakapan, pesan dan draf AI-nya. Catatan STOP dan bukti izin tetap disimpan.',
  PASSED: 'Percakapan dan calon mitra dialihkan.',
  AUTOMATION_PAUSED: 'Otomatisasi percakapan ini dijeda.',
  AUTOMATION_RESUMED: 'Otomatisasi percakapan ini dilanjutkan.',
} as const;
export type DoneCode = keyof typeof DONE;
