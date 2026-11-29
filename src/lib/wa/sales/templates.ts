/**
 * SA-1: the templates number 3 (the SALES line) may send. The sequences (SA-5) and the quote link (AI-24c) send them; the texts are what the owner submits to Meta. A body never states a figure: the
 * only digits come from a `{{n}}` parameter (a date or a time).
 */
export const WA3_TEMPLATES = {
  sales_ringan: {
    language: 'id',
    category: 'MARKETING',
    bodyParams: 0,
    text: 'Halo, ini Hydromart. Kamu sempat bertanya soal kemitraan waralaba. Kalau masih tertarik, balas pesan ini dan tim Sales akan membantu. Balas STOP untuk berhenti.',
  },
  sales_proposal: {
    language: 'id',
    category: 'MARKETING',
    bodyParams: 0,
    text: 'Halo, ini Hydromart. Prospektus kemitraan sudah kamu terima. Ada bagian yang ingin ditanyakan? Balas pesan ini, tim Sales siap membantu. Balas STOP untuk berhenti.',
  },
  sales_reengage: {
    language: 'id',
    category: 'MARKETING',
    bodyParams: 0,
    text: 'Halo, ini Hydromart. Sudah lama kita tidak membahas kemitraan. Kalau kamu masih mempertimbangkan, balas pesan ini. Balas STOP untuk berhenti.',
  },
  // AI-24c: the link of a sent quote, for a calon mitra who gave their Boleh. {{1}} = the link, {{2}} = the last valid day.
  sales_penawaran: {
    language: 'id',
    category: 'MARKETING',
    bodyParams: 2,
    text: 'Halo, ini Hydromart. Penawaran kemitraan untuk kamu sudah siap dibuka di {{1}} . Berlaku sampai {{2}}. Balas STOP untuk berhenti.',
  },
  // AI-28: the link of an offer to an active partner who gave their Boleh. {{1}} = the link, {{2}} = the last valid day. No figure in the body.
  sales_upsell: {
    language: 'id',
    category: 'MARKETING',
    bodyParams: 2,
    text: 'Halo, ini Hydromart. Ada tawaran tambahan untuk mitra Hydromart yang siap kamu buka di {{1}} . Berlaku sampai {{2}}. Balas STOP untuk berhenti.',
  },
  sales_jadwal_konfirmasi: {
    language: 'id',
    category: 'UTILITY',
    bodyParams: 2,
    text: 'Jadwal ngobrol dengan Sales Hydromart sudah dikonfirmasi: {{1}} pukul {{2}} WIB. Balas BATAL jika perlu membatalkan. Balas STOP untuk berhenti.',
  },
  sales_jadwal_pengingat: {
    language: 'id',
    category: 'UTILITY',
    bodyParams: 2,
    text: 'Pengingat: ngobrol dengan Sales Hydromart {{1}} pukul {{2}} WIB. Balas BATAL jika tidak bisa hadir.',
  },
  // AI-25b: registered here, sent by AI-25c (the reminders) and by hand from the invoice. {{1}} number, {{2}} amount, {{3}} due date, {{4}} the link.
  sales_invoice: {
    language: 'id',
    category: 'UTILITY',
    bodyParams: 4,
    text: 'Halo, ini Hydromart. Invoice {{1}} sebesar Rp{{2}} jatuh tempo {{3}}. Buka: {{4}} . Balas STOP untuk berhenti.',
  },
  // AI-25c: the billing reminder (D-3, D, D+3, D+7) of an invoice. {{1}} number, {{2}} amount, {{3}} due date. No link, no penalty wording.
  sales_pengingat_tagihan: {
    language: 'id',
    category: 'UTILITY',
    bodyParams: 3,
    text: 'Pengingat dari Hydromart: tagihan {{1}} sebesar Rp{{2}} jatuh tempo {{3}}. Bayar hanya ke rekening resmi PT yang tertera di tagihan. Balas STOP untuk berhenti.',
  },
} as const;
