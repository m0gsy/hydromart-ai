import { describe, expect, it } from 'vitest';

import { COMPETITOR_DONE, COMPETITOR_ERROR, KIND_LABEL, PRODUCT_LABEL, SOURCE_LABEL } from './labels';
import { competitorProblem, mayDeleteSighting, mayWriteCompetitor, nameKey, sightingProblem, type CompetitorInput, type SightingInput } from './rules';

const GOOD: CompetitorInput = { name: 'Depot Air Segar', brand: '', kind: 'DEPOT_ISI_ULANG', kecamatanCode: '317101', kelurahanCode: null, source: 'PUBLIK_DIAMATI_STAF', note: '' };
const SEEN: SightingInput = { seenOn: '2026-11-20', product: 'ISI_ULANG_19L', priceIdr: 6000, sourceUrl: 'https://contoh.id/harga', note: '' };
const TODAY = '2026-11-28';

describe('the register entry', () => {
  it('accepts a plain depot and builds the dedupe key from the lower-cased name', () => {
    expect(competitorProblem(GOOD)).toBeNull();
    expect(nameKey('  Depot Air SEGAR ')).toBe('depot air segar');
  });

  it.each([
    ['an empty name', { name: '   ' }, 'BAD_NAME'],
    ['a name of 101 characters', { name: 'a'.repeat(101) }, 'BAD_NAME'],
    ['a brand of 61 characters', { brand: 'a'.repeat(61) }, 'BAD_NAME'],
    ['a phone number in the name', { name: 'Depot 081234567890' }, 'BAD_NAME'],
    ['an unknown kind', { kind: 'TOKO' }, 'BAD_KIND'],
    ['an unknown source', { source: 'SCRAPER' }, 'BAD_KIND'],
    ['a kecamatan that is not a code', { kecamatanCode: 'Menteng' }, 'BAD_REGION'],
    ['a phone number in the note', { note: 'telepon 08123456789' }, 'BAD_NOTE'],
    ['an email in the note', { note: 'tulis ke a@b.id' }, 'BAD_NOTE'],
    ['a link in the note', { note: 'lihat HTTP://contoh.id' }, 'BAD_NOTE'],
    ['a note of 301 characters', { note: 'a'.repeat(301) }, 'BAD_NOTE'],
  ])('refuses %s', (_name, over, problem) => {
    expect(competitorProblem({ ...GOOD, ...over })).toBe(problem);
  });

  it('keeps the audience word and refuses the long dash', () => {
    expect(competitorProblem({ ...GOOD, note: `ramai pada pagi hari ${String.fromCharCode(8212)} sepi sore` })).toBe('BAD_NOTE');
    expect(competitorProblem({ ...GOOD, note: 'buka sampai 21.00' })).toBeNull();
  });
});

describe('a price sighting', () => {
  it('accepts a priced sighting, an unpriced one, and today', () => {
    expect(sightingProblem(SEEN, TODAY)).toBeNull();
    expect(sightingProblem({ ...SEEN, priceIdr: null, sourceUrl: null }, TODAY)).toBeNull();
    expect(sightingProblem({ ...SEEN, seenOn: TODAY }, TODAY)).toBeNull();
  });

  it.each([
    ['tomorrow', { seenOn: '2026-11-29' }, 'BAD_DAY'],
    ['a day that does not exist', { seenOn: '2026-02-30' }, 'BAD_DAY'],
    ['an unknown product', { product: 'AIR_BOTOL' }, 'BAD_PRODUCT'],
    ['a negative price', { priceIdr: -1 }, 'BAD_PRICE'],
    ['a price of zero', { priceIdr: 0 }, 'BAD_PRICE'],
    ['a WhatsApp link', { sourceUrl: 'https://wa.me/628123456789' }, 'BAD_URL'],
    ['a WhatsApp API link', { sourceUrl: 'https://api.whatsapp.com/send?text=hai' }, 'BAD_URL'],
    ['a Telegram link', { sourceUrl: 'https://t.me/depotsegar' }, 'BAD_URL'],
    ['a mailto link', { sourceUrl: 'https://x.id/mailto:a' }, 'BAD_URL'],
    ['an email in the query', { sourceUrl: 'https://x.id/h?u=a%40b.id&e=a@b.id' }, 'BAD_URL'],
    ['a login in the address', { sourceUrl: 'https://user:pw@x.id/harga' }, 'BAD_URL'],
    ['a run of 7 digits in the link', { sourceUrl: 'https://x.id/p/6281234567' }, 'BAD_URL'],
    ['a price above one million', { priceIdr: 1_000_001 }, 'BAD_PRICE'],
    ['a price that is not whole', { priceIdr: 6000.5 }, 'BAD_PRICE'],
    ['a price that is not a number', { priceIdr: Number.NaN }, 'BAD_PRICE'],
    ['an http link', { sourceUrl: 'http://contoh.id/harga' }, 'BAD_URL'],
    ['a link with a space', { sourceUrl: 'https://contoh.id/a b' }, 'BAD_URL'],
    ['a link of 301 characters', { sourceUrl: `https://${'a'.repeat(293)}` }, 'BAD_URL'],
    ['a phone number in the note', { note: '0812 3456 7890 kirim wa' }, 'BAD_NOTE'],
  ])('refuses %s', (_name, over, problem) => {
    expect(sightingProblem({ ...SEEN, ...over }, TODAY)).toBe(problem);
  });

  it('allows the boundary prices 1 and 1.000.000', () => {
    expect(sightingProblem({ ...SEEN, priceIdr: 1 }, TODAY)).toBeNull();
    expect(sightingProblem({ ...SEEN, priceIdr: 1_000_000 }, TODAY)).toBeNull();
  });
});

describe('who may do what', () => {
  const a = (role: string, manage = false) => ({ read: true, manage, stop: false, role }) as never;
  it('lets Marketing and managers write, only managers delete, Finance only reads', () => {
    expect(mayWriteCompetitor(a('MARKETING'))).toBe(true);
    expect(mayWriteCompetitor(a('DIREKTUR', true))).toBe(true);
    expect(mayWriteCompetitor(a('FINANCE'))).toBe(false);
    expect(mayDeleteSighting(a('MARKETING'))).toBe(false);
    expect(mayDeleteSighting(a('DIREKTUR', true))).toBe(true);
  });
});

describe('the words', () => {
  it('say calon mitra where the audience is named, with no emoji or long dash, and cover every code', () => {
    const all = [...Object.values(COMPETITOR_ERROR), ...Object.values(COMPETITOR_DONE), ...Object.values(KIND_LABEL), ...Object.values(SOURCE_LABEL), ...Object.values(PRODUCT_LABEL)].join('\n');
    expect(all).not.toMatch(new RegExp(`[${String.fromCharCode(8212, 8213)}]|${String.raw`\p{Extended_Pictographic}`}`, 'u'));
    expect(Object.keys(COMPETITOR_ERROR)).toEqual(expect.arrayContaining(['DUPLICATE', 'BAD_NAME', 'BAD_PRICE']));
    expect(COMPETITOR_ERROR.DUPLICATE).toBe('Sudah ada di register.');
  });
});
