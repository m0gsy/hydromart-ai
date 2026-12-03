// The words of the calon mitra CRM: every enum value and every refusal code, in Indonesian. The
// screens show these and never a raw code; a code that arrives in a query string is looked up
// here and shown only when it is a key of these tables.
import type {
  CapitalRange,
  ChecklistItem,
  ChecklistStatus,
  HistoryKind,
  LocationOwnership,
  ProspectSource,
  ProspectStage,
  Responsiveness,
  ScoreLabel,
  Seriousness,
  StartPlan,
} from '@/generated/prisma/client';

export const STAGE: Record<ProspectStage, string> = {
  NEW: 'Lead Baru',
  CONTACTED: 'Dihubungi',
  QUALIFIED: 'Terkualifikasi',
  CONSULTATION: 'Konsultasi',
  PRESENTATION: 'Presentasi & prospektus diserahkan',
  NEGOTIATION: 'Negosiasi',
  WON: 'Closing',
  LOST: 'Kalah',
  ONBOARDING: 'Onboarding',
};
/** The chip a calon mitra in the Closing stage carries (Desain Akrab page 14). */
export const WON_CHIP = 'Menang';
export const STAGES = Object.keys(STAGE) as ProspectStage[];

export const CAPITAL: Record<CapitalRange, string> = {
  UNDER_100M: 'Di bawah Rp100 juta',
  R100_250M: 'Rp100 juta sampai Rp250 juta',
  R250_500M: 'Rp250 juta sampai Rp500 juta',
  R500M_1B: 'Rp500 juta sampai Rp1 miliar',
  OVER_1B: 'Di atas Rp1 miliar',
  UNKNOWN: 'Belum diketahui',
};
export const OWNERSHIP: Record<LocationOwnership, string> = {
  OWNED: 'Milik sendiri',
  RENTED: 'Sewa',
  NONE: 'Belum punya lokasi',
  UNKNOWN: 'Belum diketahui',
};
export const START_PLAN: Record<StartPlan, string> = {
  WITHIN_1M: 'Dalam 1 bulan',
  M1_3: '1 sampai 3 bulan',
  M3_6: '3 sampai 6 bulan',
  OVER_6M: 'Lebih dari 6 bulan',
  UNDECIDED: 'Belum menentukan',
};
export const SOURCE: Record<ProspectSource, string> = {
  FORM_WARALABA: 'Formulir Waralaba',
  LEAD_ADS: 'Iklan (lead ads)',
  WA_NUMBER_3: 'WhatsApp nomor 3',
  REFERRAL: 'Referensi',
  EVENT: 'Acara',
  WALK_IN: 'Datang langsung',
  LEGACY_APPLICATION: 'Pengajuan lama',
  B2B_RISET: 'Riset B2B (badan usaha)',
  OTHER: 'Lainnya',
};
export const SERIOUSNESS: Record<Seriousness, string> = { HIGH: 'Tinggi', MEDIUM: 'Sedang', LOW: 'Rendah', NOT_ASSESSED: 'Belum dinilai' };
export const RESPONSIVENESS: Record<Responsiveness, string> = { FAST: 'Cepat', SLOW: 'Lambat', NONE: 'Tidak menjawab', NOT_ASSESSED: 'Belum dinilai' };
export const LABEL: Record<ScoreLabel, string> = { HOT: 'Panas', WARM: 'Hangat', COLD: 'Dingin' };
export const CHECKLIST_ITEM: Record<ChecklistItem, string> = {
  KTP_NPWP: 'KTP dan NPWP',
  LOCATION_PROOF: 'Bukti lokasi',
  CAPITAL_DEPOSIT: 'Setoran modal',
  FIELD_SURVEY: 'Survei lapangan',
};
export const CHECKLIST_STATUS: Record<ChecklistStatus, string> = {
  NOT_STARTED: 'Belum mulai',
  SUBMITTED: 'Sudah diserahkan',
  VERIFIED: 'Terverifikasi',
  REJECTED: 'Ditolak',
};
export const HISTORY_KIND: Record<HistoryKind, string> = {
  STAGE: 'Tahap',
  PIC: 'PIC',
  LABEL_OVERRIDE: 'Label diubah manual',
  CHECKLIST: 'Daftar periksa',
  PROSPECTUS: 'Prospektus',
  DRAFT: 'Draf depot',
  ONBOARDED: 'Onboarding',
  CONSENT: 'Persetujuan',
  ASSESSMENT: 'Penilaian',
  DETAILS: 'Data diubah',
  SIMULATION: 'Simulasi usaha',
  QUOTE: 'Penawaran',
  INVOICE: 'Invoice',
  UPSELL: 'Tawaran tambahan',
  SUGGESTION: 'Saran AI',
};

/** Why an action was refused, in words for the person who pressed the button. */
export const REFUSAL: Record<string, string> = {
  SUGGESTION_NOTE: 'Mengabaikan saran wajib disertai catatan 1 sampai 280 huruf, tanpa kata yang dilarang atau garis panjang.',
  SUGGESTION_PERSONAL: 'Catatan tidak boleh memuat nomor telepon, alamat surel, tautan, atau nama orang.',
  SUGGESTION_PIC_INACTIVE: 'PIC yang disarankan sudah tidak aktif. Pilih PIC di halaman calon mitra.',
  SUGGESTION_DECIDED: 'Saran itu sudah diputuskan atau sudah tidak berlaku.',
  SIM_INPUT_INVALID: 'Isian simulasi tidak valid: galon per hari 10 sampai 2.000, bauran penjualan bilangan bulat berjumlah 100, modal Rp1 juta sampai Rp50 miliar.',
  POINTS_INVALID: 'Poin harus bilangan bulat 0 sampai 20 untuk setiap pilihan di kelima faktor.',
  LABEL_NOTE_REQUIRED: 'Mengubah label dengan tangan wajib disertai catatan.',
  DRAFT_NOT_READY: 'Draft depot belum bisa dibuat: calon mitra harus di tahap Closing, tanggal perjanjian terisi, prospektus tercatat, dan keempat item daftar periksa Terverifikasi.',
  PROVINCE_REQUIRED: 'Provinsi calon mitra wajib diisi dulu (Ubah data).',
  NO_CONSENTED_PHONE: 'Draft depot butuh satu nomor WhatsApp calon mitra yang sudah disetujui dihubungi.',
  DRAFT_CONFLICT: 'Draft dengan isi lain sudah dikirim; minta HQ menolaknya dulu.',
  DRAFT_BUSY: 'Hydromart sedang sibuk. Coba lagi sebentar.',
  ALREADY_ONBOARDED: 'Depot untuk calon mitra ini sudah diaktifkan di hydromart.',
  CHECKLIST_INCOMPLETE: 'Hydromart menolak draft: keempat item daftar periksa harus Terverifikasi.',
  LEGACY_UNAVAILABLE: 'Lamaran lama belum bisa dibaca dari hydromart. Coba lagi sebentar.',
  HANDOVER_STATE: 'Status prospektus berubah saat Anda menyimpan. Muat ulang halaman dan periksa lagi.',
  FORBIDDEN: 'Peran Anda tidak boleh mengubah data calon mitra.',
  FAILED: 'Perubahan belum tersimpan. Coba lagi sebentar.',
  NOT_FOUND: 'Calon mitra tidak ditemukan di badan hukum Anda.',
  ALREADY_TAKEN: 'Sudah diambil Sales lain.',
  INVALID: 'Isian belum benar. Periksa lagi, lalu coba sekali lagi.',
  PHONE_INVALID: 'Nomor WhatsApp harus nomor seluler Indonesia, misalnya 0812 3456 7890.',
  ENTITY_NOT_ALLOWED: 'Badan hukum itu tidak termasuk izin Anda.',
  PROSPECT_CLOSED: 'Calon mitra ini sudah Closing, Kalah, atau Onboarding, jadi prospektusnya tidak diubah lagi.',
  PROSPECT_SIGNED: 'Calon mitra yang sudah menandatangani perjanjian tidak bisa dihapus.',
  HAS_INVOICE: 'Calon mitra yang sudah punya invoice tidak bisa dihapus: catatan keuangan disimpan 10 tahun. Cabut persetujuan nomor WhatsApp-nya bila perlu.',
  PROSPECTUS_EXISTS: 'Prospektus sudah dicatat. Untuk mengubahnya, ajukan koreksi.',
  CORRECTION_PENDING: 'Sudah ada koreksi yang menunggu persetujuan orang lain.',
  NO_ACTIVE_PROSPECTUS: 'Belum ada prospektus yang dicatat.',
  NOT_PENDING: 'Koreksi itu sudah diputuskan.',
  SAME_PERSON: 'Koreksi harus disetujui atau ditolak oleh orang lain, bukan yang mengajukannya.',
  NO_ACTIVE_CONSENT: 'Nomor ini tidak punya persetujuan yang masih berlaku.',
  PDF_INVALID: 'Berkas harus PDF, paling besar 20 MB.',
  SAME_STAGE: 'Calon mitra sudah di tahap itu.',
  TERMINAL: 'Tahap Closing, Kalah, dan Onboarding tidak diubah dengan tangan.',
  ONBOARDING_SYSTEM_ONLY: 'Tahap Onboarding terisi otomatis saat depot resmi dibuat.',
  STAGE_ORDER:
    'Tahap tidak boleh dilompati: Negosiasi hanya dari Presentasi, dan Closing hanya dari Presentasi atau Negosiasi.',
  NOTE_REQUIRED: 'Mundur ke tahap sebelumnya wajib disertai catatan.',
  LOST_REASON_REQUIRED: 'Alasan kalah wajib diisi.',
  PROSPECTUS_REQUIRED: 'Prospektus belum diserahkan: catat serah terima prospektus dulu.',
  AGREEMENT_DATE_REQUIRED: 'Tanggal penandatanganan perjanjian wajib diisi.',
  AGREEMENT_DATE_INVALID: 'Tanggal perjanjian tidak valid.',
  AGREEMENT_IN_FUTURE: 'Tanggal perjanjian tidak boleh setelah hari ini.',
  COOLING_OFF_NOT_MET: 'Perjanjian baru boleh ditandatangani 14 hari kalender setelah prospektus diserahkan.',
};

/** Why a draft depot cannot be made yet (src/lib/crm/draft.ts), one line each. */
export const BLOCKER: Record<string, string> = {
  NOT_WON: 'Calon mitra belum di tahap Closing.',
  NO_AGREEMENT_DATE: 'Tanggal perjanjian ditandatangani belum terisi.',
  NO_PROSPECTUS: 'Serah terima prospektus belum dicatat.',
  CHECKLIST_INCOMPLETE: 'Keempat item daftar periksa harus Terverifikasi.',
  NO_PROVINCE: 'Provinsi belum diisi (Ubah data).',
  NO_CONSENTED_PHONE: 'Belum ada nomor WhatsApp yang disetujui dihubungi.',
};

/** Confirmations, by key. */
export const DONE: Record<string, string> = {
  created: 'Calon mitra tersimpan.',
  simulation: 'Simulasi disimpan di calon mitra ini.',
  purged: 'Calon mitra dan semua catatannya sudah dihapus.',
  stage: 'Tahap diubah.',
  pic: 'PIC diubah.',
  take: 'Calon mitra diambil. Hubungi dalam 2 jam kerja.',
  followup: 'Tindak lanjut dicatat.',
  followupdone: 'Tindak lanjut ditandai selesai.',
  note: 'Catatan disimpan.',
  prospectus: 'Serah terima prospektus dicatat.',
  correction: 'Koreksi diajukan. Orang lain harus menyetujuinya.',
  decided: 'Keputusan koreksi dicatat.',
  checklist: 'Daftar periksa diperbarui.',
  consent: 'Persetujuan nomor diperbarui.',
  assessment: 'Penilaian disimpan dan skor dihitung ulang.',
  details: 'Data calon mitra diubah dan skor dihitung ulang.',
  draft: 'Draft depot dikirim ke hydromart. HQ yang menyetujuinya.',
  import: 'Impor selesai.',
  override: 'Label diubah manual.',
  settings: 'Setelan disimpan.',
  points: 'Poin disimpan dan skor semua calon mitra dihitung ulang.',
  pointsreset: 'Poin dikembalikan ke bawaan dan skor semua calon mitra dihitung ulang.',
  cost: 'Biaya mingguan disimpan.',
  suggestionyes: 'Saran diterima dan tindak lanjut dibuat.',
  suggestionno: 'Saran diabaikan.',
};
