// AK-5a: the editor rows of the new blocks (HERO, CARDS, TABLE, STEPS cards, HEADING anchor) round-trip through the form.
import { describe, expect, it } from 'vitest';

import { parseBlocks, type Block } from '@/site/blocks';

import { applyOp, blocksFromForm, cardsText, stepsText, tableRowsText } from './form';
import { unresolvedFigures } from './ui';

const of = <T extends Block['type']>(b: Block | undefined, type: T) => (b?.type === type ? (b as Extract<Block, { type: T }>) : (undefined as never));

const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};

describe('the editor rows of the AK-5a blocks', () => {
  it('reads a HERO, a heading anchor, numbered steps, cards and a table, and the result parses strictly', () => {
    const blocks = blocksFromForm(
      form({
        n: '5',
        b0_type: 'HERO', b0_title: 'Buka depot', b0_text: 'Waralaba.', b0_claim: '',
        b1_type: 'HEADING', b1_level: '2', b1_text: 'Cara kerja', b1_anchor: 'cara-kerja',
        b2_type: 'STEPS', b2_items: 'Konsultasi | Bicara dengan tim kami.\nPolos',
        b3_type: 'CARDS', b3_cards: 'Indowater | Pemilik merek. | 00000000-0000-4000-8000-000000000001\nKelola | Mengelola depot.',
        b4_type: 'TABLE', b4_caption: 'Paket', b4_columns: 'Paket | Modal | Titik impas', b4_rows: 'Owner | paket.owner.modal | paket.owner.bep',
      }),
    );
    expect(blocks).toEqual([
      { type: 'HERO', title: 'Buka depot', text: 'Waralaba.' },
      { type: 'HEADING', level: 2, text: 'Cara kerja', id: 'cara-kerja' },
      { type: 'STEPS', items: [{ title: 'Konsultasi', text: 'Bicara dengan tim kami.' }, 'Polos'] },
      { type: 'CARDS', items: [{ title: 'Indowater', text: 'Pemilik merek.', claimId: '00000000-0000-4000-8000-000000000001' }, { title: 'Kelola', text: 'Mengelola depot.' }] },
      { type: 'TABLE', caption: 'Paket', columns: ['Paket', 'Modal', 'Titik impas'], rows: [{ label: 'Owner', cells: [{ figureKey: 'paket.owner.modal' }, { figureKey: 'paket.owner.bep' }] }] },
    ]);
    expect(parseBlocks(blocks).ok).toBe(true);
    expect(stepsText(of(blocks[2], 'STEPS').items)).toBe('Konsultasi | Bicara dengan tim kami.\nPolos');
    expect(cardsText(of(blocks[3], 'CARDS').items)).toContain('Indowater | Pemilik merek. | 00000000-0000-4000-8000-000000000001');
    expect(tableRowsText(of(blocks[4], 'TABLE').rows)).toBe('Owner | paket.owner.modal | paket.owner.bep');
  });

  it('adds the new block types empty, and an unfinished one does not submit', () => {
    const added = applyOp([], 'add', 'TABLE');
    expect(added).toEqual([{ type: 'TABLE', columns: [], rows: [] }]);
    expect(parseBlocks(added).ok).toBe(false);
    expect(applyOp([], 'add', 'HERO')).toEqual([{ type: 'HERO', title: '', text: '' }]);
    expect(applyOp([], 'add', 'CARDS')).toEqual([{ type: 'CARDS', items: [] }]);
  });

  it('lists the unresolved figure keys of a TABLE as submit blockers', () => {
    const t = { type: 'TABLE' as const, columns: ['P', 'M'], rows: [{ label: 'O', cells: [{ figureKey: 'paket.owner.modal' }] }] };
    expect(unresolvedFigures([t], [])).toEqual(['paket.owner.modal']);
  });
});
