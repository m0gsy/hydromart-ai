/**
 * AI-14: the wording a calon mitra agrees to on the public form, and its version. The text is
 * pinned to the version by a hash in consent-text.test.ts: change the words and the test fails
 * until the version is bumped, so a stored version always names one exact wording.
 */
export const FORM_CONSENT_VERSION = '2026-11-28';
export const FORM_CONSENT_SOURCE = 'FORM_PUBLIK';
export const FORM_CONSENT_TEXT =
  'Saya setuju Hydromart menyimpan data yang saya isi di formulir ini dan menghubungi saya lewat telepon atau WhatsApp tentang kemitraan waralaba, sesuai Kebijakan Privasi Hydromart. Saya bisa menarik persetujuan ini kapan saja dengan menghubungi Sales, atau membalas STOP.';
