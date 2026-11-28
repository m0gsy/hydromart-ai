// AI-15 (PR-S2): the editor is a plain server-rendered form, no client code. Row i of the page is the fields b<i>_*;
// a button's `op` says what to do with them: up:i, down:i, del:i, add (the type chosen in `tambah`), simpan, ajukan.
// Pure, so each is tested alone. The result is a draft's blocks: a text may still be empty until the version is submitted.
import { draftBlock } from '@/lib/site/rules';
import type { Block } from '@/site/blocks';

const val = (form: FormData, key: string): string => {
  const v = form.get(key);
  return typeof v === 'string' ? v : '';
};
const lines = (s: string): string[] => s.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
/** FAQ: entries separated by a blank line; the first line of an entry is the question, the rest its answer. */
const faq = (s: string): { q: string; a: string }[] =>
  s
    .split(/\r?\n\s*\r?\n/)
    .map((e) => lines(e))
    .filter((l) => l.length > 0)
    .map((l) => ({ q: l[0]!, a: l.slice(1).join('\n') }));
export const faqText = (items: { q: string; a: string }[]): string => items.map((i) => `${i.q}\n${i.a}`).join('\n\n');

/** The rows of the form as draft blocks (unknown types are dropped by draftBlock). */
export function blocksFromForm(form: FormData): Block[] {
  const n = Math.min(Number.parseInt(val(form, 'n'), 10) || 0, 60);
  const out: Block[] = [];
  for (let i = 0; i < n; i++) {
    const f = (k: string) => val(form, `b${i}_${k}`);
    const type = f('type');
    const raw =
      type === 'HEADING' ? { type, level: Number(f('level')), text: f('text') }
      : type === 'PARAGRAPH' ? { type, text: f('text') }
      : type === 'LIST' || type === 'STEPS' ? { type, items: lines(f('items')) }
      : type === 'FAQ' ? { type, items: faq(f('faq')) }
      : type === 'CLAIM' ? { type, claimId: f('claim') }
      : type === 'FIGURE' ? { type, figureKey: f('figure') }
      : type === 'CTA' ? { type, kind: f('cta') }
      : null;
    const b = raw && draftBlock(raw);
    if (b) out.push(b);
  }
  return out;
}

const EMPTY: Record<string, Block> = {
  HEADING: { type: 'HEADING', level: 2, text: '' },
  PARAGRAPH: { type: 'PARAGRAPH', text: '' },
  LIST: { type: 'LIST', items: [] },
  STEPS: { type: 'STEPS', items: [] },
  FAQ: { type: 'FAQ', items: [] },
  CLAIM: { type: 'CLAIM', claimId: '' },
  FIGURE: { type: 'FIGURE', figureKey: '' },
  CTA: { type: 'CTA', kind: 'KONSULTASI' },
};

/** The blocks after a structural button; any other op leaves them as they are. */
export function applyOp(blocks: readonly Block[], op: string, add: string): Block[] {
  const out = [...blocks];
  const [verb, at] = op.split(':');
  const i = Number(at);
  if (op === 'add' && Object.hasOwn(EMPTY, add)) out.push(structuredClone(EMPTY[add]!));
  else if (Number.isInteger(i) && i >= 0 && i < out.length) {
    if (verb === 'del') out.splice(i, 1);
    else if (verb === 'up' && i > 0) [out[i - 1], out[i]] = [out[i]!, out[i - 1]!];
    else if (verb === 'down' && i < out.length - 1) [out[i], out[i + 1]] = [out[i + 1]!, out[i]!];
  }
  return out;
}
