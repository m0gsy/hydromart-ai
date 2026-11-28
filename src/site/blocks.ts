// AI-15: the typed blocks a site page is made of, checked by hand (like leads/schema.ts, no schema library).
// A page is plain text and these blocks only: no HTML, no markdown, no link, no image, no script, no embed.
// The ONLY way a number reaches a page is a CLAIM or FIGURE block, which renders the registry's own sentence.
import { breaksContentRules, numbersFromClaims } from '@/lib/content/rules';

export type CtaKind = 'KONSULTASI' | 'WA' | 'PELUANG';
export type Block =
  | { type: 'HEADING'; level: 2 | 3; text: string }
  | { type: 'PARAGRAPH'; text: string }
  | { type: 'LIST'; items: string[] }
  | { type: 'FAQ'; items: { q: string; a: string }[] }
  | { type: 'CLAIM'; claimId: string }
  | { type: 'FIGURE'; figureKey: string }
  | { type: 'CTA'; kind: CtaKind }
  | { type: 'STEPS'; items: string[] };

export const MAX_BLOCKS_BYTES = 20_480;
const MAX_BLOCKS = 60;
const MAX_ITEMS = 20;
const MAX_TEXT = 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const FIGURE_KEY = /^[a-z][a-z0-9_.]{2,60}$/;
const CTA_KINDS: readonly string[] = ['KONSULTASI', 'WA', 'PELUANG'];
// Hidden characters, markup and links are refused whole; a paragraph may hold line breaks.
const HIDDEN = /[\p{Cc}\p{Cf}]/u;
const MARKUP = /[<>]|https?:|www\.|\]\(/i;

/** Plain text of 1 to 1000 characters, or null. */
function text(v: unknown, multiline = false): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  if (t.length < 1 || t.length > MAX_TEXT || MARKUP.test(t) || HIDDEN.test(multiline ? t.replace(/\n/g, '') : t)) return null;
  return t;
}

const items = (v: unknown): string[] | null => {
  if (!Array.isArray(v) || v.length < 1 || v.length > MAX_ITEMS) return null;
  const out = v.map((x) => text(x));
  return out.every((x) => x !== null) ? (out as string[]) : null;
};

/** A block's exact keys: any other key (an html field, a style) refuses the block. */
const keys = (o: Record<string, unknown>, allowed: string[]): boolean => Object.keys(o).every((k) => k === 'type' || allowed.includes(k));

function block(o: unknown): Block | null {
  if (typeof o !== 'object' || o === null || Array.isArray(o)) return null;
  const b = o as Record<string, unknown>;
  switch (b.type) {
    case 'HEADING': {
      const t = text(b.text);
      return keys(b, ['level', 'text']) && (b.level === 2 || b.level === 3) && t ? { type: 'HEADING', level: b.level, text: t } : null;
    }
    case 'PARAGRAPH': {
      const t = text(b.text, true);
      return keys(b, ['text']) && t ? { type: 'PARAGRAPH', text: t } : null;
    }
    case 'LIST':
    case 'STEPS': {
      const i = items(b.items);
      return keys(b, ['items']) && i ? { type: b.type, items: i } : null;
    }
    case 'FAQ': {
      if (!keys(b, ['items']) || !Array.isArray(b.items) || b.items.length < 1 || b.items.length > MAX_ITEMS) return null;
      const faq = b.items.map((x: unknown) => {
        const r = (typeof x === 'object' && x !== null ? x : {}) as Record<string, unknown>;
        const q = text(r.q);
        const a = text(r.a, true);
        return keys(r, ['q', 'a']) && !('type' in r) && q && a ? { q, a } : null;
      });
      return faq.every((x) => x !== null) ? { type: 'FAQ', items: faq as { q: string; a: string }[] } : null;
    }
    case 'CLAIM':
      return keys(b, ['claimId']) && typeof b.claimId === 'string' && UUID.test(b.claimId) ? { type: 'CLAIM', claimId: b.claimId } : null;
    case 'FIGURE':
      return keys(b, ['figureKey']) && typeof b.figureKey === 'string' && FIGURE_KEY.test(b.figureKey) ? { type: 'FIGURE', figureKey: b.figureKey } : null;
    case 'CTA':
      return keys(b, ['kind']) && typeof b.kind === 'string' && CTA_KINDS.includes(b.kind) ? { type: 'CTA', kind: b.kind as CtaKind } : null;
    default:
      return null;
  }
}

/** The blocks of a page as stored (jsonb), or the first reason they are refused. Built fresh, so nothing unknown survives. */
export function parseBlocks(input: unknown): { ok: true; blocks: Block[] } | { ok: false; error: string } {
  if (!Array.isArray(input)) return { ok: false, error: 'Isi halaman harus berupa daftar blok.' };
  if (input.length > MAX_BLOCKS || Buffer.byteLength(JSON.stringify(input)) > MAX_BLOCKS_BYTES) return { ok: false, error: 'Halaman terlalu panjang.' };
  const blocks: Block[] = [];
  for (const [i, raw] of input.entries()) {
    const b = block(raw);
    if (!b) return { ok: false, error: `Blok ${i + 1} tidak valid.` };
    blocks.push(b);
  }
  return { ok: true, blocks };
}

/** Every sentence a person typed into the blocks (claim and figure sentences come from the registry). */
export function typedTexts(blocks: readonly Block[]): string[] {
  return blocks.flatMap((b) => {
    switch (b.type) {
      case 'HEADING':
      case 'PARAGRAPH':
        return [b.text];
      case 'LIST':
      case 'STEPS':
        return b.items;
      case 'FAQ':
        return b.items.flatMap((x) => [x.q, x.a]);
      default:
        return [];
    }
  });
}

/** The claims and figures a page cites: what the service writes to site_version_claims once the keys are resolved. */
export function blockRefs(blocks: readonly Block[]): { claimIds: string[]; figureKeys: string[] } {
  const uniq = (xs: string[]) => [...new Set(xs)];
  return {
    claimIds: uniq(blocks.flatMap((b) => (b.type === 'CLAIM' ? [b.claimId] : []))),
    figureKeys: uniq(blocks.flatMap((b) => (b.type === 'FIGURE' ? [b.figureKey] : []))),
  };
}

/** What is wrong with the words of a page (title and meta included), or null: forbidden wording, or a number no cited claim holds. */
export function wordsProblem(words: readonly string[], cited: readonly { text: string }[]): 'WORDING' | 'NUMBERS' | null {
  if (words.some(breaksContentRules)) return 'WORDING';
  return words.every((w) => numbersFromClaims(w, cited)) ? null : 'NUMBERS';
}
