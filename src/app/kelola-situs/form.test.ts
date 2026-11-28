import { describe, expect, it } from 'vitest';

import type { Block } from '@/site/blocks';

import { applyOp, blocksFromForm, faqText } from './form';

const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};

describe('blocksFromForm', () => {
  it('reads each row by its type, lists per line and FAQ entries per blank line', () => {
    const blocks = blocksFromForm(
      form({
        n: '6',
        b0_type: 'HEADING',
        b0_level: '3',
        b0_text: 'Judul',
        b1_type: 'LIST',
        b1_items: 'satu\r\n\r\ndua',
        b2_type: 'FAQ',
        b2_faq: 'Apa?\nIni.\nLanjut.\n\nKapan?\nSekarang.',
        b3_type: 'FIGURE',
        b3_figure: 'paket.owner.modal',
        b4_type: 'CTA',
        b4_cta: 'WA',
        b5_type: 'IMAGE',
      }),
    );
    expect(blocks).toEqual([
      { type: 'HEADING', level: 3, text: 'Judul' },
      { type: 'LIST', items: ['satu', 'dua'] },
      {
        type: 'FAQ',
        items: [
          { q: 'Apa?', a: 'Ini.\nLanjut.' },
          { q: 'Kapan?', a: 'Sekarang.' },
        ],
      },
      { type: 'FIGURE', figureKey: 'paket.owner.modal' },
      { type: 'CTA', kind: 'WA' },
    ]);
  });
  it('round-trips a FAQ through the editor text', () => {
    const items = [
      { q: 'A?', a: 'B.' },
      { q: 'C?', a: 'D.' },
    ];
    expect(blocksFromForm(form({ n: '1', b0_type: 'FAQ', b0_faq: faqText(items) }))).toEqual([{ type: 'FAQ', items }]);
  });
  it('ignores a count past 60 and a missing count', () => {
    expect(blocksFromForm(form({}))).toEqual([]);
    expect(blocksFromForm(form({ n: '9999', b0_type: 'PARAGRAPH', b0_text: 'x' }))).toEqual([{ type: 'PARAGRAPH', text: 'x' }]);
  });
});

describe('applyOp', () => {
  const p = (text: string): Block => ({ type: 'PARAGRAPH', text });
  const rows = [p('a'), p('b'), p('c')];
  it('moves a row up or down, not past either end', () => {
    expect(applyOp(rows, 'up:1', '')).toEqual([p('b'), p('a'), p('c')]);
    expect(applyOp(rows, 'down:1', '')).toEqual([p('a'), p('c'), p('b')]);
    expect(applyOp(rows, 'up:0', '')).toEqual(rows);
    expect(applyOp(rows, 'down:2', '')).toEqual(rows);
  });
  it('removes a row and adds an empty block of a known type', () => {
    expect(applyOp(rows, 'del:0', '')).toEqual([p('b'), p('c')]);
    expect(applyOp(rows, 'add', 'FIGURE')).toEqual([...rows, { type: 'FIGURE', figureKey: '' }]);
    expect(applyOp(rows, 'add', 'IMAGE')).toEqual(rows);
  });
  it('leaves the rows alone for save, submit and a bad index', () => {
    for (const op of ['simpan', 'ajukan', 'del:9', 'del:-1', 'del:x', '']) expect(applyOp(rows, op, ''), op).toEqual(rows);
  });
});
