import { describe, expect, it } from 'vitest';

import { kabKotaOf, matchLocation } from './match-location';

const KEC = [
  { code: '3216110', name: 'Kecamatan Setu' },
  { code: '3216050', name: 'Cikarang Utara' },
  { code: '3674040', name: 'Setu' },
];

describe('matchLocation', () => {
  it('tells the two Setu apart by their kab/kota', () => {
    expect(matchLocation('Setu, Kab. Bekasi', KEC)).toEqual({ city: 'Kab. Bekasi', province: 'Jawa Barat', districtCode: '3216110', districtName: 'Kecamatan Setu' });
    expect(matchLocation('Setu, Kota Tangerang Selatan', KEC)).toEqual({ city: 'Kota Tangerang Selatan', province: 'Banten', districtCode: '3674040', districtName: 'Setu' });
  });
  it('ignores case, spacing, "kec." and the long kabupaten form', () => {
    expect(matchLocation('  kec. setu , kabupaten   bekasi ', KEC).districtCode).toBe('3216110');
    expect(matchLocation('Kecamatan Setu, Kab Bekasi', KEC).districtCode).toBe('3216110');
  });
  it('does not match a bare "Bekasi": kabupaten or kota', () => {
    expect(kabKotaOf('Bekasi')).toBeNull();
    expect(matchLocation('Bekasi', KEC)).toEqual({ city: 'Bekasi', province: null, districtCode: null, districtName: null });
    expect(matchLocation('Setu, Bekasi', KEC).province).toBeNull();
  });
  it('reads Kab.Bekasi and Kab. Bekasi, but not a name that merely starts with kota or kab', () => {
    expect(kabKotaOf('Kab.Bekasi')?.code).toBe('3216');
    expect(kabKotaOf('Kab. Bekasi')?.code).toBe('3216');
    expect(kabKotaOf('Kotamobagu')).toBeNull();
    expect(matchLocation('Kotamobagu').city).toBe('Kotamobagu');
  });
  it('accepts a name that is only one kind', () => {
    expect(matchLocation('Depok').province).toBe('Jawa Barat');
    expect(matchLocation('Kota Depok').city).toBe('Kota Depok');
  });
  it('finds Cikarang Utara and keeps the province when the kecamatan is unknown', () => {
    expect(matchLocation('Cikarang Utara, Kab. Bekasi', KEC).districtName).toBe('Cikarang Utara');
    expect(matchLocation('Tambun, Kab. Bekasi', KEC)).toEqual({ city: 'Kab. Bekasi', province: 'Jawa Barat', districtCode: null, districtName: null });
  });
  it('does not take a kecamatan from another kab/kota', () => {
    expect(matchLocation('Setu, Kota Depok', KEC).districtCode).toBeNull();
  });
  it('leaves an unknown place unmatched and city non-empty (text after the last comma)', () => {
    expect(matchLocation('Desa Antah, Kab. Berantah', KEC)).toEqual({ city: 'Kab. Berantah', province: null, districtCode: null, districtName: null });
    expect(matchLocation('Antah').city).toBe('Antah');
  });
  it('treats an ambiguous kab/kota name as no match', () => {
    expect(kabKotaOf('Tangerang')).toBeNull();
    expect(kabKotaOf('Serang')).toBeNull();
    expect(kabKotaOf('Kota Serang')?.code).toBe('3673');
  });
});
