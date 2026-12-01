// AI-24a: the rules of a quote or proposal, pure. A template is a sentence bank whose numbers are only CLAIM and FIGURE
// blocks (the AI-15 checks, reused); a quote freezes what those blocks resolve to on the day it is sent. No LLM here.
import { createHash } from 'node:crypto';

import type { LiveClaim } from '@/lib/claims/read';
import { breaksContentRules } from '@/lib/content/rules';
import { COOLING_OFF_DAYS } from '@/lib/crm/stages';
import { addDays } from '@/lib/read/format';
import { checksPass as siteChecksPass, draftBlocks, siteChecks, siteVersionToken, type SiteCited, type SiteChecks } from '@/lib/site/rules';
import type { Block } from '@/site/blocks';

/** The kinds a person may write a template or a quote for in AI-24 (UPSELL opens with AI-28). */
export const DOC_KINDS = ['QUOTE', 'PROPOSAL'] as const;
export type DocKindName = (typeof DOC_KINDS)[number];
export const isDocKind = (v: string): v is DocKindName => (DOC_KINDS as readonly string[]).includes(v);
/** AI-28: the third kind. Its templates are written like the others, but it is only offered to an eligible active partner (src/lib/upsell). */
export const UPSELL = 'UPSELL';
export const isTemplateKind = (v: string): v is DocKindName | typeof UPSELL => isDocKind(v) || v === UPSELL;

export const TEMPLATE_TITLE_MAX = 120;
export const NOTE_MAX = 200;
export const REASON_MAX = 300;
/** The validity a person may choose when sending, in days (doc_settings.quote_valid_days is the default, 7..30). */
export const VALID_DAYS = [7, 14, 30] as const;
/** The validity preselected on the send form: the largest allowed choice not above doc_settings.quote_valid_days, else 14. */
export const defaultValidDays = (setting: number | undefined): number => [...VALID_DAYS].reverse().find((d) => setting !== undefined && d <= setting) ?? 14;
/** A cited claim must outlive the validity by this many days. */
export const CLAIM_MARGIN_DAYS = 7;

const TEMPLATE_BLOCKS: readonly string[] = ['HEADING', 'PARAGRAPH', 'LIST', 'STEPS', 'CLAIM', 'FIGURE'];

/** The blocks of a template draft: the AI-15 draft blocks without FAQ and CTA, or null. */
export function templateBlocks(raw: unknown): Block[] | null {
  const blocks = draftBlocks(raw);
  return blocks && blocks.every((b) => TEMPLATE_BLOCKS.includes(b.type) && (b.type !== 'STEPS' || b.items.every((i) => typeof i === 'string'))) ? blocks : null;
}

export type TemplateWords = { title: string; blocks: readonly Block[] };

/** The three automatic checks of a template: the AI-15 ones over its title and blocks. */
export const templateChecks = (v: TemplateWords, cited: readonly SiteCited[], day: string): SiteChecks => siteChecks({ title: v.title, metaTitle: '', metaDescription: '', blocks: v.blocks }, cited, day);
export const checksPass = siteChecksPass;

/** What the approver saw; approval is refused when it changed since. */
export const templateToken = (v: TemplateWords & { status: string; submittedAt: Date | null }, cited: readonly SiteCited[]): string =>
  siteVersionToken({ title: v.title, metaTitle: '', metaDescription: '', blocks: v.blocks, status: v.status, submittedAt: v.submittedAt }, cited);

/** The next number of a kind, from the numbers it has. */
export const nextNumber = (existing: readonly number[]): number => Math.max(0, ...existing) + 1;

export type SnapshotItem =
  | { type: 'HEADING'; level: 2 | 3; text: string }
  | { type: 'PARAGRAPH'; text: string }
  | { type: 'LIST'; items: string[] }
  | { type: 'STEPS'; items: string[] }
  | { type: 'CLAIM'; claimId: string; figureKey: string | null; text: string; sourceLabel: string; prospectusLabel: string | null; validTo: string | null }
  | { type: 'FIGURE'; claimId: string; figureKey: string | null; text: string; sourceLabel: string; prospectusLabel: string | null; validTo: string | null };

/**
 * The blocks of a template resolved against the claims of the day: a CLAIM by id, a FIGURE by the claim holding its key.
 * Null when one does not resolve (the caller says CLAIM_NOT_VALID).
 */
export function buildSnapshot(blocks: readonly Block[], claims: readonly LiveClaim[]): SnapshotItem[] | null {
  const out: SnapshotItem[] = [];
  for (const b of blocks) {
    if (b.type === 'CLAIM' || b.type === 'FIGURE') {
      const c = claims.find((x) => (b.type === 'CLAIM' ? x.id === b.claimId : x.figureKey === b.figureKey));
      if (!c) return null;
      out.push({ type: b.type, claimId: c.id, figureKey: c.figureKey, text: c.text, sourceLabel: c.sourceLabel, prospectusLabel: c.prospectusLabel, validTo: c.validTo });
    } else if (b.type === 'HEADING' || b.type === 'PARAGRAPH') out.push(b);
    else if (b.type === 'LIST') out.push({ type: 'LIST', items: b.items });
    else if (b.type === 'STEPS' && b.items.every((i) => typeof i === 'string')) out.push({ type: 'STEPS', items: b.items as string[] });
    else return null; // FAQ and CTA never reach a quote
  }
  return out;
}

/** The ids of the claims a snapshot cites, once each. */
export const snapshotClaimIds = (items: readonly SnapshotItem[]): string[] => [...new Set(items.flatMap((i) => (i.type === 'CLAIM' || i.type === 'FIGURE' ? [i.claimId] : [])))];

/** The identity of the document: the same words, claims and prospectus always give the same hash. */
export const snapshotHash = (items: readonly SnapshotItem[], prospectusLabel: string, note: string | null): string =>
  createHash('sha256').update(JSON.stringify({ items, prospectusLabel, note })).digest('hex');

const AFTER_QUALIFIED = ['QUALIFIED', 'CONSULTATION', 'PRESENTATION', 'NEGOTIATION'] as const;

export type QuoteError =
  | 'STAGE'
  | 'NO_ACTIVE_PROSPECTUS'
  | 'BAD_NOTE'
  | 'BAD_DAYS'
  | 'LABEL_MISMATCH'
  | 'CLAIM_ENDS_SOON'
  | 'NO_TEMPLATE';

export type QuoteInput = {
  stage: string;
  /** The ACTIVE handover, or null. */
  handover: { versionLabel: string; handedOn: string } | null;
  items: readonly SnapshotItem[];
  note: string | null;
  validDays: number;
  today: string;
  /** AI-28: an offer to an active partner. The stage rule is replaced by the eligibility query; the handover, label, note and claim rules stay. */
  upsell?: boolean;
};

/**
 * The rules checked at create and again inside the send transaction: stage, the ACTIVE handover and its version label
 * (the numbers are the ones of the prospectus the calon mitra holds), a number-free note, and a claim that outlives the link.
 * Returns the first problem and, for CLAIM_ENDS_SOON, the day the nearest claim ends.
 */
export function quoteProblem(q: QuoteInput): { error: QuoteError; on?: string; labels?: [string, string] } | null {
  if (!q.upsell && !(AFTER_QUALIFIED as readonly string[]).includes(q.stage)) return { error: 'STAGE' };
  if (!q.handover) return { error: 'NO_ACTIVE_PROSPECTUS' };
  if (q.note !== null && (q.note.length > NOTE_MAX || /[0-9]/.test(q.note) || breaksContentRules(q.note))) return { error: 'BAD_NOTE' };
  if (!(VALID_DAYS as readonly number[]).includes(q.validDays)) return { error: 'BAD_DAYS' };
  const cited = q.items.filter((i): i is Extract<SnapshotItem, { claimId: string }> => i.type === 'CLAIM' || i.type === 'FIGURE');
  const other = cited.find((c) => c.prospectusLabel !== null && c.prospectusLabel !== q.handover!.versionLabel);
  if (other) return { error: 'LABEL_MISMATCH', labels: [other.prospectusLabel!, q.handover.versionLabel] };
  const until = addDays(q.today, q.validDays);
  const ends = cited.flatMap((c) => (c.validTo !== null && c.validTo < addDays(until, CLAIM_MARGIN_DAYS) ? [c.validTo] : [])).sort()[0];
  return ends ? { error: 'CLAIM_ENDS_SOON', on: ends } : null;
}

/** The earliest day the agreement may be signed: the handover day plus the cooling-off days (computed, never typed). */
export const earliestSignOn = (handedOn: string): string => addDays(handedOn, COOLING_OFF_DAYS);

/** The fixed footer of a document (not editable, not typed by anyone): what the document is not, and where its numbers come from. */
export const docFooter = (prospectusLabel: string): string =>
  `Dokumen ini adalah penawaran, bukan perjanjian dan bukan permintaan pembayaran. Angka berasal dari prospektus ${prospectusLabel} dan asumsi HQ yang diberi label. Tidak ada jaminan hasil usaha.`;
