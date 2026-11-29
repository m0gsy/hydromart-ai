// AI-19b: the fixed texts of the assist cards and the limits. What happened travels back as a code in `?ai=`, never as text.
import type { AssistFailure } from '@/lib/assist/run';

export const LIMIT_PER_PERSON_HOUR = 30;
export const LIMIT_CHAT_SECONDS = 20;

export type AssistCode = AssistFailure | 'DONE' | 'NOT_ALLOWED' | 'NOT_READY' | 'NOT_FOUND' | 'LIMIT_PERSON' | 'LIMIT_CHAT' | 'BAD_INPUT' | 'NO_PROSPECT' | 'NO_QUOTE' | 'PROSPECT_CLOSED';

/** DM is a REPLY told the Sales flow step (stored as REPLY); QUALIFY, DM and PROPOSAL are Sales only (AI-27). */
export const KINDS = ['FAQ', 'REPLY', 'SUMMARY', 'QUALIFY', 'DM', 'PROPOSAL'] as const;
export type Kind = (typeof KINDS)[number];
export const isKind = (v: unknown): v is Kind => typeof v === 'string' && (KINDS as readonly string[]).includes(v);

export const CODE_TEXT: Record<string, string> = {
  DONE: 'Draf siap. Periksa sebelum dipakai.',
  NO_MATCH: 'Belum ada jawaban resmi untuk ini; tulis sendiri.',
  PERSONAL_DATA: 'Fitur ini belum aktif (izin pengiriman data belum ada).',
  NOT_CONFIGURED: 'Fitur ini belum aktif (belum disiapkan).',
  DISABLED: 'Fitur ini belum aktif.',
  NOT_ALLOWED: 'Anda tidak punya izin untuk ini.',
  NOT_READY: 'WhatsApp belum siap.',
  NOT_FOUND: 'Percakapan tidak ditemukan.',
  LIMIT_PERSON: `Batas ${LIMIT_PER_PERSON_HOUR} draf per jam sudah tercapai. Coba lagi nanti.`,
  LIMIT_CHAT: `Tunggu ${LIMIT_CHAT_SECONDS} detik sebelum meminta draf lagi untuk percakapan ini.`,
  NO_TEXT: 'Pesan terakhir bukan teks atau isinya sudah dihapus, jadi belum bisa dibuat drafnya.',
  SWITCHED_OFF: 'Asisten sedang dimatikan.',
  NO_CAP: 'Asisten belum punya plafon biaya.',
  CAPPED: 'Plafon biaya bulan ini sudah habis.',
  BAD_INPUT: 'Permintaan tidak dikenali.',
  NO_PROSPECT: 'Percakapan ini belum terhubung ke calon mitra.',
  NO_QUOTE: 'Belum ada penawaran yang sudah dikirim untuk calon mitra ini.',
  PROSPECT_CLOSED: 'Data calon mitra ini sudah tidak bisa diubah.',
};
/** Anything else a draft can fail on (the model, a check): one honest line. */
export const codeText = (code: string | undefined): string | null => (code === undefined ? null : (CODE_TEXT[code] ?? 'Draf tidak dibuat. Tulis sendiri.'));

export const KIND_LABEL: Record<Kind, string> = { FAQ: 'Saran balasan', REPLY: 'Draf balasan', SUMMARY: 'Ringkasan percakapan', QUALIFY: 'Saran isian', DM: 'Balasan DM', PROPOSAL: 'Ringkasan pengantar' };

/** "Sumber: K1, K3" from the claims a draft cites, in the order shown. */
export const sourceLine = (cited: readonly unknown[]): string => `Sumber: ${cited.map((_, i) => `K${i + 1}`).join(', ')}`;
