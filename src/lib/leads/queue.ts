/**
 * AI-14: the shared queue a public-form lead waits in until a Sales person takes it (Ambil).
 * It stands in for the PIC and for created_by on the lead. It is not a hydromart account: every
 * consumer of pic_account_id / created_by either shows QUEUE_NAME for it or leaves it out
 * (src/lib/crm/pics.ts, queries.ts, weekly.ts, the lead events in src/lib/events/contract.ts).
 */
export const FORM_QUEUE_ACCOUNT = '00000000-0000-4000-8000-000000000014';
export const QUEUE_NAME = 'Antrean formulir';
export const isQueue = (id: string | null | undefined): boolean => (id ?? '').toLowerCase() === FORM_QUEUE_ACCOUNT;
