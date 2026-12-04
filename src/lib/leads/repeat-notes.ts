// The history note a repeat submission writes (kind DETAILS, by_account_id NULL), one per channel. crm_purge_expired counts
// exactly these as contact from the person (migration 20261215100000_crm_purge_no_news), so a note changed or added here must
// change there too: repeat-notes.test.ts holds the newest crm_purge_expired migration to this list.
export const REPEAT_NOTES = ['formulir dikirim lagi', 'iklan Meta dikirim lagi', 'chat WhatsApp nomor 3'] as const;
export type RepeatNote = (typeof REPEAT_NOTES)[number];
