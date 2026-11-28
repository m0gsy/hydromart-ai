import { describe, expect, it } from 'vitest';

import type { Block } from '@/site/blocks';

import { blockDiff, checksPass, draftBlocks, siteChecks, siteVersionToken, type SiteCited } from './rules';

const DAY = '2026-12-10';
const claim = (over: Partial<SiteCited> = {}): SiteCited => ({
  id: '00000000-0000-4000-8000-000000000001',
  text: 'Modal awal paket Owner Rp 150 juta.',
  status: 'APPROVED',
  validFrom: '2026-01-01',
  validTo: null,
  figureKey: 'paket.owner.modal',
  ...over,
});
const words = (blocks: Block[], over: Record<string, string> = {}) => ({ title: 'Peluang', metaTitle: 'Peluang', metaDescription: 'Paket kemitraan.', blocks, ...over });

describe('draftBlocks', () => {
  it('keeps an unfinished draft, empty texts included, and drops unknown keys', () => {
    expect(draftBlocks([{ type: 'PARAGRAPH', text: '  ' }, { type: 'LIST', items: ['a', ' '], html: '<b>' }, { type: 'CTA', kind: 'X' }])).toEqual([
      { type: 'PARAGRAPH', text: '' },
      { type: 'LIST', items: ['a', ''] },
      { type: 'CTA', kind: 'KONSULTASI' },
    ]);
  });
  it('refuses an unknown type, a non-list and a page over 60 blocks or 20 KB', () => {
    expect(draftBlocks([{ type: 'IMAGE', src: 'x' }])).toBeNull();
    expect(draftBlocks({})).toBeNull();
    expect(draftBlocks(Array.from({ length: 61 }, () => ({ type: 'PARAGRAPH', text: 'a' })))).toBeNull();
    expect(draftBlocks([{ type: 'PARAGRAPH', text: 'x'.repeat(21_000) }])).toBeNull();
  });
});

describe('siteChecks', () => {
  const figure: Block[] = [
    { type: 'FIGURE', figureKey: 'paket.owner.modal' },
    { type: 'PARAGRAPH', text: 'Modal awal paket Owner Rp 150 juta.' },
  ];
  it('passes when every cited claim and figure is valid and every number comes from one', () => {
    expect(checksPass(siteChecks(words(figure), [claim()], DAY))).toBe(true);
  });
  it('fails the claims check for a figure with no claim, a withdrawn claim and a claim not valid on the day', () => {
    expect(siteChecks(words(figure), [], DAY).claims).toBe(false);
    expect(siteChecks(words(figure), [claim({ status: 'WITHDRAWN' })], DAY).claims).toBe(false);
    expect(siteChecks(words(figure), [claim({ validTo: '2026-12-09' })], DAY).claims).toBe(false);
    expect(siteChecks(words([{ type: 'CLAIM', claimId: '00000000-0000-4000-8000-000000000002' }]), [claim()], DAY).claims).toBe(false);
  });
  it('fails the numbers check for a digit typed on the page that no cited claim holds, in the title too', () => {
    expect(siteChecks(words([{ type: 'PARAGRAPH', text: 'Balik modal 12 bulan.' }]), [claim()], DAY).numbers).toBe(false);
    expect(siteChecks(words(figure, { title: 'Paket 99' }), [claim()], DAY).numbers).toBe(false);
  });
  it('fails the wording check for a promise or the wrong audience word', () => {
    expect(siteChecks(words([{ type: 'PARAGRAPH', text: 'Hasil dijamin untuk Anda.' }]), [], DAY).wording).toBe(false);
    expect(siteChecks(words([{ type: 'PARAGRAPH', text: `Cari ${['inves', 'tor'].join('')} baru.` }]), [], DAY).wording).toBe(false);
  });
});

describe('siteVersionToken and blockDiff', () => {
  const v = { ...words([{ type: 'PARAGRAPH', text: 'a' }]), status: 'PENDING', submittedAt: new Date('2026-12-01T00:00:00Z') };
  it('changes when the words or a cited claim change', () => {
    const base = siteVersionToken(v, [claim()]);
    expect(siteVersionToken(v, [claim()])).toBe(base);
    expect(siteVersionToken({ ...v, title: 'Lain' }, [claim()])).not.toBe(base);
    expect(siteVersionToken(v, [claim({ status: 'WITHDRAWN' })])).not.toBe(base);
  });
  it('lists the blocks added, removed and changed by position', () => {
    const a: Block[] = [
      { type: 'PARAGRAPH', text: 'a' },
      { type: 'PARAGRAPH', text: 'b' },
    ];
    expect(blockDiff(a, a)).toEqual([]);
    expect(blockDiff(a, [{ type: 'PARAGRAPH', text: 'a' }, { type: 'PARAGRAPH', text: 'c' }, { type: 'CTA', kind: 'WA' }])).toEqual(['Blok 2 berubah.', 'Blok 3 ditambah.']);
    expect(blockDiff(a, [a[0]!])).toEqual(['Blok 2 dihapus.']);
  });
});
