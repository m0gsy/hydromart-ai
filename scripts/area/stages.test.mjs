// Categories, normalise and dedupe on a handful of synthetic rows.
import { describe, expect, it } from 'vitest';
import { B2B_CATEGORY_IDS, CATEGORIES, categorize, compileRules, unmappedCounts } from './categories.mjs';
import { dedupe, dice } from './dedupe.mjs';
import {
  jakartaDate, nameKey, normalizeFsq, normalizeOsm, normalizeOverture, parseOtherTags,
} from './normalize.mjs';

const rules = compileRules();
const ctx = { bbox: { west: 106, south: -7, east: 107, north: -6 }, minConfidence: 0.5, excludeDatasets: new Set(['alltheplaces']) };

describe('categories', () => {
  it('has the 13 b2b ids in priority order, the reseller and the competitor', () => {
    expect(B2B_CATEGORY_IDS).toEqual([
      'kos', 'sekolah', 'pesantren', 'tempat_ibadah', 'klinik', 'bengkel', 'salon', 'kebugaran',
      'rumah_makan', 'kantor_ruko', 'laundry', 'penginapan', 'pabrik_gudang',
    ]);
    expect(CATEGORIES.filter((c) => c.kind !== 'b2b').map((c) => [c.id, c.kind])).toEqual([
      ['agen_galon', 'reseller'],
      ['depot_air', 'competitor'],
    ]);
  });
  const rec = (source, name, rawCategories) => ({ source, name, rawCategories });
  it('maps each source and every kind', () => {
    expect(categorize(rec('overture', 'SDN Satu', ['elementary_school']), rules)).toMatchObject({ category: 'sekolah', kind: 'b2b', categoryConfidence: 0.9 });
    expect(categorize(rec('osm', 'Masjid Satu', ['building=mosque']), rules).category).toBe('tempat_ibadah');
    expect(categorize(rec('foursquare_os', 'Klinik Satu', ['Health and Medicine > Dentist']), rules)).toMatchObject({ category: 'klinik', categoryConfidence: 0.6 });
    expect(categorize(rec('osm', 'Toko Satu', ['shop=water']), rules)).toMatchObject({ category: 'agen_galon', kind: 'reseller' });
    expect(categorize(rec('overture', 'Depot Air Segar', ['shop']), rules)).toMatchObject({ category: 'depot_air', kind: 'competitor' });
    expect(categorize(rec('osm', 'Toko Bangunan', ['shop=hardware']), rules)).toMatchObject({ category: 'unmapped', kind: 'unmapped' });
  });
  it('a name rule outranks a source category, even a more confident one', () => {
    expect(categorize(rec('osm', 'Pondok Pesantren Nurul', ['amenity=school']), rules).category).toBe('pesantren');
    // "Pondok" alone is a place name (Pondok Gede, Pondok Indah): a bank or a police post there is not a pesantren.
    expect(categorize(rec('osm', 'Polsek Pondok Gede', ['amenity=police']), rules).category).toBe('unmapped');
    expect(categorize(rec('osm', 'BRI Pondok Gede', ['amenity=bank']), rules).category).toBe('kantor_ruko');
    expect(categorize(rec('osm', 'HKBP Pondok Gede', ['amenity=place_of_worship']), rules).category).toBe('tempat_ibadah');
    expect(categorize(rec('overture', 'Kos Melati', ['elementary_school']), rules).category).toBe('kos');
    expect(categorize(rec('osm', 'Toko Galon Jaya', ['shop=convenience']), rules).category).toBe('agen_galon');
  });
  it('maps the newer Overture names (owner decision 8 Dec 2026)', () => {
    expect(categorize(rec('overture', 'Masjid Al Ikhlas', ['muslim_place_of_worship']), rules).category).toBe('tempat_ibadah');
    expect(categorize(rec('overture', 'Kopi Senja', ['coffee_shop']), rules)).toMatchObject({ category: 'rumah_makan', categoryConfidence: 0.8 });
    expect(categorize(rec('overture', 'Wisma Melati', ['lodging']), rules).category).toBe('penginapan');
    expect(categorize(rec('overture', 'Kantor Kelurahan', ['government_office']), rules)).toMatchObject({ category: 'kantor_ruko', categoryConfidence: 0.7 });
    expect(categorize(rec('overture', 'Bimbel Cerdas', ['education']), rules)).toMatchObject({ category: 'sekolah', categoryConfidence: 0.7 });
  });
  it('a source rule only applies to its own source', () => {
    expect(categorize(rec('overture', 'Rumah Doa', ['amenity=place_of_worship']), rules).category).toBe('unmapped');
  });
  it('rejects a rule for an unknown category', () => {
    expect(() => compileRules([{ source: 'any', match: { nameRegex: 'x' }, category: 'nope', confidence: 1 }])).toThrow(/unknown category/);
  });
  it('counts unmapped source categories, most frequent first', () => {
    const recs = [
      { kind: 'unmapped', source: 'osm', rawCategories: ['shop=hardware'] },
      { kind: 'unmapped', source: 'osm', rawCategories: ['shop=hardware'] },
      { kind: 'unmapped', source: 'overture', rawCategories: [] },
      { kind: 'b2b', source: 'osm', rawCategories: ['amenity=school'] },
    ];
    expect(unmappedCounts(recs)).toEqual([
      { source: 'osm', category: 'shop=hardware', count: 2 },
      { source: 'overture', category: '(none)', count: 1 },
    ]);
  });
});

describe('normalize', () => {
  const ov = (extra = {}) => ({
    id: 'a1', name: '  Kos   Contoh\u0007 Satu ', category: 'guest_house', confidence: 0.8,
    phones: ['021 1234 5678', '0811 1111 111'], addresses: [{ freeform: 'Jl. Contoh 1', locality: 'Jakarta', postcode: '10000' }],
    operating_status: 'open', lng: 106.8123456789, lat: -6.2,
    sources: [{ dataset: 'Meta', update_time: '2026-10-01T00:00:00.000Z' }], ...extra,
  });
  it('cleans name, address, phone, point and keeps the licence per record', () => {
    const { record } = normalizeOverture(ov(), ctx);
    expect(record).toMatchObject({
      source: 'overture', sourceId: 'a1', sourceDataset: 'Meta', license: 'CDLA-Permissive-2.0',
      sourceUpdated: '2026-10-01', name: 'Kos Contoh Satu', address: 'Jl. Contoh 1, Jakarta, 10000',
      phone: '+628111111111', phoneRejected: false, lat: -6.2, lng: 106.812346, confidence: 0.8,
    });
  });
  it('names the reason for every drop', () => {
    expect(normalizeOverture(ov({ name: ' ' }), ctx).drop).toBe('noName');
    expect(normalizeOverture(ov({ operating_status: 'closed' }), ctx).drop).toBe('closed');
    expect(normalizeOverture(ov({ confidence: 0.2 }), ctx).drop).toBe('lowConfidence');
    expect(normalizeOverture(ov({ confidence: undefined }), ctx).drop).toBe('lowConfidence');
    expect(normalizeOverture(ov({ sources: [{ dataset: 'Nobody' }] }), ctx).drop).toBe('unlicensed');
    expect(normalizeOverture(ov({ sources: [{ dataset: 'Meta', license: 'proprietary' }] }), ctx).drop).toBe('unlicensed');
    expect(normalizeOverture(ov({ sources: [{ dataset: 'AllThePlaces' }] }), ctx).drop).toBe('excludedDataset');
    expect(normalizeOverture(ov({ lat: -8 }), ctx).drop).toBe('outOfBbox');
    expect(normalizeOverture(ov({ lat: 'x' }), ctx).drop).toBe('outOfBbox');
  });
  it('reads a per-record licence when the source gives one', () => {
    const r = normalizeOverture(ov({ sources: [{ dataset: 'Meta', license: 'CDLA Permissive 2.0' }] }), ctx);
    expect(r.record.license).toBe('CDLA-Permissive-2.0');
  });
  it('flags a record whose only number is a landline', () => {
    expect(normalizeOverture(ov({ phones: ['021 1234 5678'] }), ctx).record).toMatchObject({ phone: '', phoneRejected: true });
  });
  it('reads OSM from Overpass tags and from GDAL other_tags', () => {
    const a = normalizeOsm({ id: 'node/1', lat: -6.2, lng: 106.8, tags: { name: 'Toko Satu', shop: 'water', phone: '0811 1111 111;021 111', 'addr:street': 'Jl. A', 'addr:housenumber': '2' } }, ctx).record;
    expect(a).toMatchObject({ source: 'osm', license: 'ODbL-1.0', phone: '+628111111111', address: 'Jl. A 2', rawCategories: ['shop=water'] });
    const b = normalizeOsm({ id: 'way/2', lat: -6.2, lng: 106.8, name: 'Masjid', other_tags: '"building"=>"mosque","contact:mobile"=>"0811 1111 112"' }, ctx).record;
    expect(b).toMatchObject({ rawCategories: ['building=mosque'], phone: '+628111111112' });
    expect(parseOtherTags('"a"=>"b","c d"=>"e \\"q\\""')).toEqual({ a: 'b', 'c d': 'e "q"' });
  });
  it('reads Foursquare OS and drops a closed place', () => {
    const row = { fsq_place_id: 'f1', name: 'Klinik', latitude: -6.2, longitude: 106.8, tel: '0811 1111 111', fsq_category_labels: ['Health and Medicine > Dentist'], date_refreshed: '2026-07-01' };
    expect(normalizeFsq(row, ctx).record).toMatchObject({ source: 'foursquare_os', license: 'Apache-2.0', sourceUpdated: '2026-07-01' });
    expect(normalizeFsq({ ...row, date_closed: '2026-01-01' }, ctx).drop).toBe('closed');
  });
  it('builds a match key without diacritics, punctuation and stop words', () => {
    expect(nameKey('Toko Kopi Éna, CV')).toBe('ena kopi');
    expect(nameKey('Warung Contoh')).toBe('contoh');
  });
  it('dates the run in Asia/Jakarta, not UTC', () => {
    expect(jakartaDate(new Date('2026-11-27T18:00:00Z'))).toBe('2026-11-28');
  });
});

describe('dedupe', () => {
  let n = 0;
  const rec = (o) => ({
    source: 'overture', sourceId: `id${(n += 1)}`, license: 'CDLA-Permissive-2.0', phone: '', fsqIds: [],
    category: 'salon', kind: 'b2b', categoryConfidence: 0.9, categoryRule: 1, lat: -6.2, lng: 106.8, ...o,
    nameKey: o.nameKey ?? o.name.toLowerCase(),
  });
  it('dice is 1 for equal keys and 0 for disjoint ones', () => {
    expect(dice('abc', 'abc')).toBe(1);
    expect(dice('abcd', 'wxyz')).toBe(0);
  });
  it('merges an FSQ OS row into the Overture row that carries its id', () => {
    const o = rec({ name: 'Sekolah Contoh', fsqIds: ['f1'] });
    const f = rec({ source: 'foursquare_os', sourceId: 'f1', license: 'Apache-2.0', name: 'Lain Sekali', lat: -6.21, phone: '+628111111111' });
    const out = dedupe([f, o]);
    expect(out.records).toHaveLength(1);
    expect(out.records[0]).toMatchObject({ source: 'overture', alsoIn: 'foursquare_os:f1', phone: '+628111111111', license: 'CDLA-Permissive-2.0;Apache-2.0' });
    expect(out.merged).toBe(1);
  });
  it('keeps one of an Overture id that appears twice', () => {
    const a = rec({ name: 'Salon Dua', sourceId: 'same' });
    expect(dedupe([a, { ...a }]).records).toHaveLength(1);
  });
  it('merges within 75 m on a similar name, and keeps the Overture point and name', () => {
    const o = rec({ name: 'Salon Contoh Cantik' });
    const m = rec({ source: 'osm', license: 'ODbL-1.0', name: 'Salon Contoh Cantik', lat: -6.2002 });
    const out = dedupe([m, o]).records;
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ source: 'overture', lat: -6.2, license: 'CDLA-Permissive-2.0', alsoIn: `osm:${m.sourceId}` });
  });
  it('keeps the same name 200 m apart as two businesses', () => {
    const a = rec({ name: 'Salon Contoh Cantik' });
    const b = rec({ name: 'Salon Contoh Cantik', lat: -6.2018 });
    expect(dedupe([a, b]).records).toHaveLength(2);
  });
  it('merges a shared phone within 300 m, not beyond', () => {
    const a = rec({ name: 'Alfa Satu', phone: '+628111111111' });
    expect(dedupe([a, rec({ name: 'Beta Dua', phone: '+628111111111', lat: -6.2018 })]).records).toHaveLength(1);
    expect(dedupe([a, rec({ name: 'Beta Dua', phone: '+628111111111', lat: -6.205 })]).records).toHaveLength(2);
  });
  it('takes the phone from a lower-precedence member and unions only the licences that gave a field', () => {
    const o = rec({ name: 'Salon Contoh Cantik' });
    const m = rec({ source: 'osm', license: 'ODbL-1.0', name: 'Salon Contoh Cantik', phone: '+628112222222' });
    const k = rec({ source: 'foursquare_os', license: 'Apache-2.0', name: 'Salon Contoh Cantik' });
    const [r] = dedupe([o, m, k]).records;
    expect(r).toMatchObject({ phone: '+628112222222', license: 'CDLA-Permissive-2.0;ODbL-1.0' });
    expect(r.alsoIn.split('|').sort()).toEqual([`foursquare_os:${k.sourceId}`, `osm:${m.sourceId}`]);
  });
  it('merges a chain transitively', () => {
    const a = rec({ name: 'Salon Contoh Cantik' });
    const b = rec({ name: 'Salon Contoh Cantik', lat: -6.20055, source: 'osm', license: 'ODbL-1.0' });
    const c = rec({ name: 'Salon Contoh Cantik', lat: -6.2011, source: 'osm', license: 'ODbL-1.0' });
    expect(dedupe([a, b, c]).records).toHaveLength(1);
  });
  it('never merges two kinds, but lets an unmapped record join a mapped one', () => {
    const shop = rec({ name: 'Depot Segar', category: 'depot_air', kind: 'competitor' });
    const school = rec({ name: 'Depot Segar', category: 'sekolah', kind: 'b2b', source: 'osm', license: 'ODbL-1.0' });
    expect(dedupe([shop, school]).records).toHaveLength(2);
    const unmapped = rec({ name: 'Depot Segar', category: 'unmapped', kind: 'unmapped', source: 'osm', license: 'ODbL-1.0' });
    const [r] = dedupe([unmapped, school]).records;
    expect(r.category).toBe('sekolah');
  });
  it('a survivor with no category borrows the first mapped one', () => {
    const o = rec({ name: 'Salon Contoh Cantik', category: 'unmapped', kind: 'unmapped', categoryConfidence: 0 });
    const m = rec({ source: 'osm', license: 'ODbL-1.0', name: 'Salon Contoh Cantik' });
    expect(dedupe([o, m]).records[0]).toMatchObject({ source: 'overture', category: 'salon', kind: 'b2b' });
  });
  it('counts groups over five members', () => {
    const many = Array.from({ length: 6 }, () => rec({ name: 'Salon Contoh Cantik' }));
    const out = dedupe(many);
    expect(out.groupsOverSize5).toBe(1);
    expect(out.records[0]).not.toHaveProperty('mergedCount');
  });
});
