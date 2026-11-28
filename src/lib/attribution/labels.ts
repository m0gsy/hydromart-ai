// AI-17a: the words of the attribution screens. A result travels in the query string as one of these codes, never as text.
import type { CampaignObjective, CampaignStatus, CodeHolderKind, CodeStatus, SourceBand } from '@/generated/prisma/client';

export const BAND: Record<SourceBand, string> = { DIRECT: 'Langsung', AD: 'Iklan', VIDEO: 'Video', REFERRAL: 'Kode referral' };
export const OBJECTIVE: Record<CampaignObjective, string> = { FORMULIR: 'Formulir daftar mitra', LEAD_ADS: 'Formulir Meta (lead ads)', WHATSAPP: 'WhatsApp nomor 3' };
export const CAMPAIGN_STATUS: Record<CampaignStatus, string> = { PLANNED: 'Direncanakan', LIVE: 'Tayang', ENDED: 'Selesai' };
export const HOLDER_KIND: Record<CodeHolderKind, string> = { PARTNER: 'Mitra', STAFF: 'Staf', OTHER: 'Lainnya' };
export const CODE_STATUS: Record<CodeStatus, string> = { ACTIVE: 'Aktif', PAUSED: 'Dijeda', RETIRED: 'Dicabut' };

export const ATTR_ERROR: Record<string, string> = {
  NOT_ALLOWED: 'Peran Anda tidak boleh melakukan ini.',
  INVALID: 'Isian belum benar. Periksa lagi.',
  NOT_FOUND: 'Data tidak ditemukan.',
  CODE_SHAPE: 'Kode kampanye hanya huruf kecil, angka, titik, garis bawah dan strip, paling banyak 64 karakter.',
  CODE_RESERVED: 'Kode itu dipakai untuk kode referral, video atau varian iklan. Pilih kode lain.',
  CODE_TAKEN: 'Kode kampanye itu sudah dipakai.',
  LIMIT: 'Batas kode tercapai: paling banyak 2 kode per pemegang dan 200 kode aktif.',
  NOT_RETIRED: 'Cabut kode lebih dulu sebelum menghapusnya.',
  FAILED: 'Belum tersimpan. Coba lagi sebentar.',
};
export const ATTR_DONE: Record<string, string> = {
  CAMPAIGN: 'Kampanye tersimpan.',
  STATUS: 'Status kampanye tersimpan.',
  SPEND: 'Biaya iklan tersimpan.',
  ISSUED: 'Kode referral diterbitkan.',
  CODE_SET: 'Status kode tersimpan.',
  REMOVED: 'Kode dihapus.',
};
