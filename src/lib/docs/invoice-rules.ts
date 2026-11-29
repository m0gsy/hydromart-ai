// AI-25b: the rules of an invoice for a calon mitra, pure. Two kinds: BOOKING_FEE (biaya pendaftaran, allowed before the 14 days
// after the prospectus handover, its amount and refund wording only from the two booking claims) and REGULAR (every other line,
// KEUANGAN claims of the prospectus, only from handedOn + 14 days). Every number is written in an approved, valid, legal-cleared
// claim. The database holds the same rules as triggers (migration 20261201130000). No LLM here.
import { createHash } from 'node:crypto';

import { breaksContentRules } from '@/lib/content/rules';
import { COOLING_OFF_DAYS } from '@/lib/crm/stages';
import { addDays } from '@/lib/read/format';

export const INVOICE_KINDS = ['BOOKING_FEE', 'REGULAR'] as const;
export type InvoiceKindName = (typeof INVOICE_KINDS)[number];
export const isInvoiceKind = (v: string): v is InvoiceKindName => (INVOICE_KINDS as readonly string[]).includes(v);

/** The figure keys of the booking fee: its amount, and the sentence that says when it is refunded. Both are legal-required claims. */
export const BOOKING_FEE_KEY = 'biaya.booking';
export const BOOKING_TERMS_KEY = 'biaya.booking.pengembalian';

export const MEMO_MAX = 200;
export const REASON_MAX = 300;
/** An invoice is for a calon mitra that reached negotiation (or is already signed), never one that is lost. */
export const INVOICE_STAGES = ['NEGOTIATION', 'WON', 'ONBOARDING'] as const;

/** Whole rupiah with dots: Rp5.000.000. */
export function idr(n: number): string {
  const d = String(Math.abs(n));
  let out = '';
  for (let i = 0; i < d.length; i += 1) out += (i > 0 && (d.length - i) % 3 === 0 ? '.' : '') + d[i];
  return `${n < 0 ? '-' : ''}Rp${out}`;
}

// The same pattern as the database trigger: "Rp", an optional space, then dotted thousands or plain digits.
const AMOUNT = /Rp ?([0-9]{1,3}(?:[.][0-9]{3}){1,4}|[0-9]{1,15})/g;
/** The rupiah amounts written in a claim's sentence. */
export const amountsIn = (text: string): number[] => [...text.matchAll(AMOUNT)].map((m) => Number(m[1]!.split('.').join('')));
/** The one amount of a claim, or null when it has none or says two different ones (Finance cannot pick, so the claim must be clear). */
export function unitOf(text: string): number | null {
  const all = [...new Set(amountsIn(text))];
  return all.length === 1 ? all[0]! : null;
}

/** PPN in whole rupiah, rounded half up: the same arithmetic as the trigger. */
export const ppnOf = (subtotal: number, bp: number): number => Math.floor((subtotal * bp + 5000) / 10000);
export const dueOn = (issueDate: string, days: number): string => addDays(issueDate, days);
/** The first day a REGULAR invoice may be issued for a prospectus handed over on `handedOn`. */
export const regularFrom = (handedOn: string): string => addDays(handedOn, COOLING_OFF_DAYS);
/** The invoice number the trigger writes, for tests and for reading. */
export const invoiceNumber = (prefix: string, year: number, seq: number): string => `${prefix}/INV/${year}/${String(seq).padStart(5, '0')}`;

export type InvoiceError =
  | 'INVOICE_STAGE'
  | 'NO_ACTIVE_PROSPECTUS'
  | 'BAD_NOTE'
  | 'NO_BOOKING_CLAIM'
  | 'NO_FEE_CLAIM'
  | 'BAD_AMOUNT'
  | 'LABEL_MISMATCH'
  | 'TOO_EARLY';

/** A claim as an invoice line sees it: what the registry holds, plus its source kind. */
export type FeeClaim = { id: string; text: string; category: string; figureKey: string | null; sourceKind: string; sourceLabel: string; prospectusLabel: string | null };
export type InvoiceInput = {
  kind: InvoiceKindName;
  stage: string;
  handover: { versionLabel: string; handedOn: string } | null;
  memo: string | null;
  today: string;
  /** The amount lines, in order. For a booking fee: the one booking claim. */
  amounts: readonly FeeClaim[];
  /** The terms lines (booking fee only): the refund wording. */
  terms: readonly FeeClaim[];
};

const isBooking = (c: FeeClaim) => c.figureKey === BOOKING_FEE_KEY || c.figureKey === BOOKING_TERMS_KEY;

/**
 * The rules checked at draft and again inside the issue transaction. Returns the first problem and, for TOO_EARLY, the first
 * day a regular invoice may be issued. The cleared-today test is the caller's (it asks the registry); the claims it hands
 * over already passed it.
 */
export function invoiceProblem(i: InvoiceInput): { error: InvoiceError; on?: string; labels?: [string, string] } | null {
  if (!(INVOICE_STAGES as readonly string[]).includes(i.stage)) return { error: 'INVOICE_STAGE' };
  if (!i.handover) return { error: 'NO_ACTIVE_PROSPECTUS' };
  if (i.memo !== null && (i.memo.length > MEMO_MAX || /[0-9]/.test(i.memo) || breaksContentRules(i.memo))) return { error: 'BAD_NOTE' };
  if (i.kind === 'BOOKING_FEE') {
    if (i.amounts.length !== 1 || i.terms.length < 1 || i.amounts[0]!.figureKey !== BOOKING_FEE_KEY || i.terms.some((t) => t.figureKey !== BOOKING_TERMS_KEY)) return { error: 'NO_BOOKING_CLAIM' };
  } else {
    if (i.amounts.length < 1 || i.terms.length > 0) return { error: 'NO_FEE_CLAIM' };
    if (i.amounts.some((c) => c.category !== 'KEUANGAN' || c.sourceKind !== 'PROSPEKTUS' || isBooking(c))) return { error: 'NO_FEE_CLAIM' };
    const from = regularFrom(i.handover.handedOn);
    if (i.today < from) return { error: 'TOO_EARLY', on: from };
  }
  if (i.kind === 'BOOKING_FEE' && [...i.amounts, ...i.terms].some((c) => c.sourceKind === 'ASUMSI_HQ')) return { error: 'NO_BOOKING_CLAIM' };
  if (i.amounts.some((c) => unitOf(c.text) === null)) return { error: 'BAD_AMOUNT' };
  const other = [...i.amounts, ...i.terms].find((c) => c.prospectusLabel !== null && c.prospectusLabel !== i.handover!.versionLabel);
  return other ? { error: 'LABEL_MISMATCH', labels: [other.prospectusLabel!, i.handover.versionLabel] } : null;
}

export type SnapshotLine = { role: 'AMOUNT' | 'TERMS'; label: string; text: string; qty: number; unitIdr: number; amountIdr: number };
/** The identity of the document: the same parties, lines, totals, account and days always give the same hash. The number is not in it (the trigger takes it after). */
export const invoiceHash = (c: {
  kind: string;
  billToName: string;
  billToCity: string;
  prospectusLabel: string;
  lines: readonly SnapshotLine[];
  subtotalIdr: number;
  ppnBp: number;
  ppnIdr: number;
  totalIdr: number;
  issueDate: string;
  dueOn: string;
  bank: string;
  accountNumber: string;
  accountHolder: string;
  sellerName: string;
  taxInvoiceRef: string | null;
  memo: string | null;
}): string => createHash('sha256').update(JSON.stringify(c)).digest('hex');

/** Finance, and SUPER_ADMIN as a manager, issue and mark paid and void. */
export const mayIssue = (role: string): boolean => role === 'FINANCE' || role === 'SUPER_ADMIN';
