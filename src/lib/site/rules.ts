// AI-15 (PR-S2): the rules of a site page version, pure. A page may carry only words that pass the house rules and
// numbers that come from the claims it cites (CLAIM and FIGURE blocks); the database holds the same (site_cites_valid).
import { createHash } from 'node:crypto';

import { blockRefs, hasPlaceholder, MAX_BLOCKS_BYTES, typedTexts, type Block, type CtaKind, type StepItem } from '@/site/blocks';
import { breaksContentRules, numbersFromClaims, validOn, type CitedClaim } from '@/lib/content/rules';

export type SiteCited = CitedClaim & { figureKey: string | null };
export type SiteWords = { title: string; metaTitle: string; metaDescription: string; blocks: readonly Block[] };
export type SiteChecks = { /** Every cited claim and figure is approved and valid on the day, and every block has its claim. */ claims: boolean; wording: boolean; numbers: boolean };

export const FIELD_LIMITS = { title: 120, metaTitle: 60, metaDescription: 160, note: 300 } as const;

const CTAS: readonly string[] = ['KONSULTASI', 'WA', 'PELUANG'];
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.map(str) : []);

/**
 * A block as the editor keeps it while a draft is unfinished: the type must be known and only its own keys survive,
 * but a text may still be empty (submit runs the strict parseBlocks). Null when the type is unknown.
 */
export function draftBlock(raw: unknown): Block | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const b = raw as Record<string, unknown>;
  switch (b.type) {
    case 'HEADING':
      return { type: 'HEADING', level: b.level === 3 ? 3 : 2, text: str(b.text), ...(str(b.id) ? { id: str(b.id) } : {}) };
    case 'HERO':
      return { type: 'HERO', title: str(b.title), text: str(b.text), ...(str(b.claimId) ? { claimId: str(b.claimId) } : {}) };
    case 'CARDS':
      return { type: 'CARDS', items: (Array.isArray(b.items) ? b.items : []).slice(0, 6).map((x: unknown) => { const r = (x ?? {}) as Record<string, unknown>; return { title: str(r.title), text: str(r.text), ...(str(r.claimId) ? { claimId: str(r.claimId) } : {}) }; }) };
    case 'TABLE': {
      const rows = Array.isArray(b.rows) ? b.rows : [];
      return {
        type: 'TABLE',
        ...(str(b.caption) ? { caption: str(b.caption) } : {}),
        columns: strs(b.columns),
        rows: rows.map((r: unknown) => { const o = (r ?? {}) as Record<string, unknown>; return { label: str(o.label), cells: (Array.isArray(o.cells) ? o.cells : []).map((c: unknown) => ({ figureKey: str((c as { figureKey?: unknown })?.figureKey) })) }; }),
      };
    }
    case 'PARAGRAPH':
      return { type: 'PARAGRAPH', text: str(b.text) };
    case 'LIST':
      return { type: 'LIST', items: strs(b.items) };
    case 'STEPS':
      return { type: 'STEPS', items: (Array.isArray(b.items) ? b.items : []).map((x: unknown): StepItem => (typeof x === 'object' && x !== null ? { title: str((x as { title?: unknown }).title), text: str((x as { text?: unknown }).text) } : str(x))) };
    case 'FAQ':
      return { type: 'FAQ', items: (Array.isArray(b.items) ? b.items : []).map((x: unknown) => ({ q: str((x as { q?: unknown })?.q), a: str((x as { a?: unknown })?.a) })) };
    case 'CLAIM':
      return { type: 'CLAIM', claimId: str(b.claimId) };
    case 'FIGURE':
      return { type: 'FIGURE', figureKey: str(b.figureKey) };
    case 'CTA':
      return { type: 'CTA', kind: (CTAS.includes(str(b.kind)) ? str(b.kind) : 'KONSULTASI') as CtaKind };
    default:
      return null;
  }
}

/** The blocks of a draft, or null when one has an unknown type or the page is too long. */
export function draftBlocks(raw: unknown): Block[] | null {
  if (!Array.isArray(raw) || raw.length > 60) return null;
  const out = raw.map(draftBlock);
  if (out.some((b) => b === null)) return null;
  return Buffer.byteLength(JSON.stringify(out)) > MAX_BLOCKS_BYTES ? null : (out as Block[]);
}

/** Every sentence a person typed on the page, title and meta included. */
export const wordsOf = (v: SiteWords): string[] => [v.title, v.metaTitle, v.metaDescription, ...typedTexts(v.blocks)];

/**
 * The three automatic checks of a version: the claims it cites (by id and by figure key) are all approved and valid on
 * the day, no forbidden wording, no number that no cited claim holds. Recomputed on submit, on approve and in the inbox.
 */
export function siteChecks(v: SiteWords, cited: readonly SiteCited[], day: string): SiteChecks {
  const refs = blockRefs(v.blocks);
  const words = wordsOf(v);
  return {
    claims:
      refs.claimIds.every((id) => cited.some((c) => c.id === id && validOn(c, day))) &&
      refs.figureKeys.every((k) => cited.some((c) => c.figureKey === k && validOn(c, day))) &&
      cited.every((c) => validOn(c, day)),
    wording: !words.some((w) => breaksContentRules(w) || hasPlaceholder(w)) && !cited.some((c) => hasPlaceholder(c.text)),
    numbers: words.every((w) => numbersFromClaims(w, cited)),
  };
}
export const checksPass = (c: SiteChecks): boolean => c.claims && c.wording && c.numbers;

/** What the approver saw: the words, the blocks and the state of the claims they cite. Approval is refused when it changed since. */
export const siteVersionToken = (v: SiteWords & { status: string; submittedAt: Date | null }, cited: readonly SiteCited[]): string =>
  createHash('sha256')
    .update(JSON.stringify([v.title, v.metaTitle, v.metaDescription, v.blocks, v.status, v.submittedAt?.toISOString() ?? null, cited.map((c) => [c.id, c.status, c.validFrom, c.validTo, c.text]).sort()]))
    .digest('hex')
    .slice(0, 16);

/** The blocks that changed against another version, by position, as short Indonesian lines. */
export function blockDiff(before: readonly Block[], after: readonly Block[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < Math.max(before.length, after.length); i++) {
    if (i >= before.length) out.push(`Blok ${i + 1} ditambah.`);
    else if (i >= after.length) out.push(`Blok ${i + 1} dihapus.`);
    else if (JSON.stringify(before[i]) !== JSON.stringify(after[i])) out.push(`Blok ${i + 1} berubah.`);
  }
  return out;
}
