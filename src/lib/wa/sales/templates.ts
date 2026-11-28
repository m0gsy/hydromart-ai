/**
 * SA-1: the templates number 3 (the SALES line) may send. Nothing sends them yet (SA-5 sequences,
 * SA-6 booking); the texts are what the owner submits to Meta. A body never states a figure: the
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
} as const;
