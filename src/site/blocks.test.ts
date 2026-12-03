import { describe, expect, it } from 'vitest';

import { blockRefs, MAX_BLOCKS_BYTES, parseBlocks, typedTexts, wordsProblem } from './blocks';

const ID = '00000000-0000-4000-8000-000000000001';
const ok = (v: unknown) => parseBlocks(v);

describe('parseBlocks', () => {
  it('allows a HERO only as the first block and only once (one h1 per page)', () => {
    const hero = { type: 'HERO', title: 'T', text: 'x' };
    const para = { type: 'PARAGRAPH', text: 'y' };
    expect(ok([hero, para]).ok).toBe(true);
    expect(ok([para, hero]).ok).toBe(false);
    expect(ok([hero, hero]).ok).toBe(false);
  });

  it('accepts every block type and keeps only the known keys', () => {
    const r = ok([
      { type: 'HEADING', level: 2, text: 'Bagaimana prosesnya' },
      { type: 'PARAGRAPH', text: 'Satu baris.\nBaris dua.' },
      { type: 'LIST', items: ['a', 'b'] },
      { type: 'FAQ', items: [{ q: 'Apa?', a: 'Ini.' }] },
      { type: 'CLAIM', claimId: ID },
      { type: 'FIGURE', figureKey: 'paket.owner.modal' },
      { type: 'CTA', kind: 'WA' },
      { type: 'STEPS', items: ['Konsultasi'] },
    ]);
    expect(r.ok && r.blocks).toHaveLength(8);
  });

  it.each([
    ['not a list', { type: 'PARAGRAPH', text: 'x' }],
    ['unknown type', [{ type: 'HTML', html: 'x' }]],
    ['an extra key (html, style)', [{ type: 'PARAGRAPH', text: 'x', html: '<b>x</b>' }]],
    ['markup in a text', [{ type: 'PARAGRAPH', text: 'a <b>b</b>' }]],
    ['a link in a text', [{ type: 'PARAGRAPH', text: 'lihat https://contoh.test' }]],
    ['a markdown link', [{ type: 'PARAGRAPH', text: '[teks](x)' }]],
    ['a hidden character', [{ type: 'PARAGRAPH', text: 'a' + String.fromCharCode(0x200b) + 'b' }]],
    ['a line break in a heading', [{ type: 'HEADING', level: 2, text: 'a\nb' }]],
    ['a heading level 1', [{ type: 'HEADING', level: 1, text: 'x' }]],
    ['an empty text', [{ type: 'PARAGRAPH', text: '  ' }]],
    ['a bad claim id', [{ type: 'CLAIM', claimId: 'abc' }]],
    ['a bad figure key', [{ type: 'FIGURE', figureKey: 'Paket Owner' }]],
    ['an unknown call to action', [{ type: 'CTA', kind: 'BELI' }]],
    ['an empty list', [{ type: 'LIST', items: [] }]],
    ['an extra key in a question', [{ type: 'FAQ', items: [{ q: 'a', a: 'b', html: 'x' }] }]],
  ])('refuses %s', (_name, input) => {
    expect(ok(input).ok).toBe(false);
  });

  it('refuses a page over the size cap', () => {
    const big = Array.from({ length: 30 }, () => ({ type: 'PARAGRAPH', text: 'x'.repeat(900) }));
    expect(JSON.stringify(big).length).toBeGreaterThan(MAX_BLOCKS_BYTES);
    expect(ok(big).ok).toBe(false);
  });
});

describe('what a page cites and says', () => {
  it('lists each cited claim and figure once', () => {
    const r = ok([{ type: 'CLAIM', claimId: ID }, { type: 'CLAIM', claimId: ID }, { type: 'FIGURE', figureKey: 'paket.owner.modal' }]);
    expect(r.ok && blockRefs(r.blocks)).toEqual({ claimIds: [ID], figureKeys: ['paket.owner.modal'] });
  });

  it('reads the typed words, not the registry sentences', () => {
    const r = ok([{ type: 'HEADING', level: 2, text: 'H' }, { type: 'CLAIM', claimId: ID }, { type: 'FAQ', items: [{ q: 'Q', a: 'A' }] }]);
    expect(r.ok && typedTexts(r.blocks)).toEqual(['H', 'Q', 'A']);
  });

  it('refuses a promise, the wrong audience word, and a number no cited claim holds', () => {
    const promise = ['pasti', 'untung'].join(' ');
    expect(wordsProblem([`Depot ${promise}`], [])).toBe('WORDING');
    expect(wordsProblem([['calon', 'inves' + 'tor'].join(' ')], [])).toBe('WORDING');
    expect(wordsProblem(['Modal 100 juta'], [])).toBe('NUMBERS');
    expect(wordsProblem(['Modal 100 juta'], [{ text: 'Modal 100 juta rupiah.' }])).toBeNull();
    expect(wordsProblem(['Calon mitra bertanya'], [])).toBeNull();
  });
});
