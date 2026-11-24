import { describe, expect, it } from 'vitest';
import { hidePersonalData } from './privacy';

// Odd characters are built from code points, so this file holds none of them literally.
const cp = (...points: number[]) => String.fromCodePoint(...points);
const NBSP = cp(0xa0);
const NARROW_NBSP = cp(0x202f);
const EN_DASH = cp(0x2013);
const NB_HYPHEN = cp(0x2011);
const ZERO_WIDTH = cp(0x200b);
const SOFT_HYPHEN = cp(0xad);
// What a phone's copy and paste leaves around a number: left-to-right embedding, then pop.
const LRE = cp(0x202a);
const PDF = cp(0x202c);
const FULL_WIDTH_PLUS = cp(0xff0b);
const FULL_WIDTH_AT = cp(0xff20);
const fullWidth = (text: string) =>
  [...text].map((c) => (c >= '0' && c <= '9' ? cp(0xff10 + Number(c)) : c)).join('');

const hide = (text: string) => hidePersonalData([text]).texts[0];

describe('hidePersonalData: Indonesian phone numbers in their written forms', () => {
  it.each([
    '081234567890',
    '0812-3456-7890',
    '0812 3456 7890',
    '0812.3456.7890',
    '0812-345-678',
    '+6281234567890',
    '+62 812-3456-7890',
    '+62 812 3456 7890',
    '+62-812-3456-7890',
    '+62 (0)812 3456 7890',
    '+ 62 812 3456 7890',
    '(+62) 812 3456 7890',
    '62 812 3456 7890',
    '6281234567890',
    '0062 812 3456 7890',
    '(021) 1234 5678',
    '021-1234-5678',
    '021 12345678',
    '+62 21 1234 5678',
    '(0251) 123456',
    '812-3456-7890',
  ])('hides %s', (phone) => {
    expect(hide(phone)).toMatch(/^\(?\[TELEPON_1\]$/);
  });

  it('hides it among words and punctuation, in a wa.me link and in brackets', () => {
    expect(hide('Hubungi saya di 0812-3456-7890, terima kasih.')).toBe('Hubungi saya di [TELEPON_1], terima kasih.');
    expect(hide('https://wa.me/6281234567890?text=halo')).toBe('https://wa.me/[TELEPON_1]?text=halo');
    expect(hide('HP:081234567890ya')).toBe('HP:[TELEPON_1]ya');
    expect(hide('(0812 3456 7890)')).toBe('([TELEPON_1])');
  });

  it('sees through non-breaking spaces, other dashes, invisible marks and full-width digits', () => {
    expect(hide(`0812${NBSP}3456${NARROW_NBSP}7890`)).toBe('[TELEPON_1]');
    expect(hide(`0812${EN_DASH}3456${NB_HYPHEN}7890`)).toBe('[TELEPON_1]');
    expect(hide(`nomor ${LRE}+62 812-3456-7890${PDF} ya`)).toBe('nomor [TELEPON_1] ya');
    expect(hide(`08${ZERO_WIDTH}12${SOFT_HYPHEN}3456 7890`)).toBe('[TELEPON_1]');
    expect(hide(fullWidth('081234567890'))).toBe('[TELEPON_1]');
    expect(hide(`${FULL_WIDTH_PLUS}62 812 3456 7890`)).toBe('[TELEPON_1]');
  });

  it('keeps two numbers apart, finds one right after a date, and gives one number one placeholder', () => {
    expect(hide('0812-3456-7890 0813-1111-2222')).toBe('[TELEPON_1] [TELEPON_2]');
    expect(hide('0812 3456 7890 0813 1111 2222')).toBe('[TELEPON_1] [TELEPON_2]');
    expect(hide('0812-3456-7890 dan +62 813 1111 2222')).toBe('[TELEPON_1] dan [TELEPON_2]');
    expect(hide('rapat 08-11-2026 0812 3456 7890')).toBe('rapat 08-11-2026 [TELEPON_1]');
    expect(hide('0812-3456-7890 atau +6281234567890')).toBe('[TELEPON_1] atau [TELEPON_1]');
  });

  it.each([
    'omzet Rp45.200.000',
    'omzet Rp625.000.000',
    '625.000.000 galon',
    'omzet Rp1.625.000.000',
    'omzet Rp62.812.345.678',
    'rapat 08-11-2026 pukul 10.00',
    'jam buka 08.00-21.00',
    'tahun 2026, kode pos 17111',
    'nilai 0 5 10 15 20',
    'naik 12,5% dari 1.240 galon',
    'order 12 dan 13',
  ])('leaves %s alone', (text) => {
    expect(hide(text)).toBe(text);
  });
});

describe('hidePersonalData: email, NIK, credentials, long digit runs', () => {
  it('hides email addresses, the same one in any case once', () => {
    expect(hide('budi.santoso+promo@contoh.co.id')).toBe('[EMAIL_1]');
    expect(hide('Kirim ke <BUDI@Contoh.Test> atau budi@contoh.test.')).toBe('Kirim ke <[EMAIL_1]> atau [EMAIL_1].');
    expect(hide(`budi${FULL_WIDTH_AT}contoh.test`)).toBe('[EMAIL_1]');
    // An email holding a phone number is hidden whole, as an email.
    expect(hide('budi081234567890@contoh.test')).toBe('[EMAIL_1]');
  });

  it('hides sixteen digits as a NIK, with or without separators', () => {
    expect(hide('NIK 3201234567890001')).toBe('NIK [NIK_1]');
    expect(hide('3201 2345 6789 0001')).toBe('[NIK_1]');
    expect(hide('32.01.23.456789.0001')).toBe('[NIK_1]');
    expect(hide('3201-2345-6789-0001 dan 3201234567890001')).toBe('[NIK_1] dan [NIK_1]');
    expect(hide('kartu 4111 1111 1111 1111')).toBe('kartu [NIK_1]');
  });

  it('hides a JWT, a key, an id: 32 or more letters and digits in one run', () => {
    expect(hide('token eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiIxMjMifQ.c2lnbmF0dXJl')).toBe('token [KODE_1]');
    expect(hide(`kunci sk-test-${'a1'.repeat(20)}`)).toBe('kunci [KODE_1]');
    expect(hide('akun 3f2a9c1e-5b7d-4e8a-9c21-7d4e5f6a8b90')).toBe('akun [KODE_1]');
    const word = 'pertanggungjawabannyapertanggungjawabannya';
    expect(hide(word)).toBe(word);
  });

  it('hides any other run of seven digits or more, as the answer trail refuses them', () => {
    expect(hide('rekening 1234567890')).toBe('rekening [ANGKA_1]');
    expect(hide('kode 1234567')).toBe('kode [ANGKA_1]');
    expect(hide('kode 123456')).toBe('kode 123456');
    expect(hide('32012345678900012')).toBe('[ANGKA_1]');
  });
});

describe('hidePersonalData: the mapping', () => {
  it('numbers across every text of one call and puts the originals back, from that call only', () => {
    const hidden = hidePersonalData([
      'Telepon 0812-3456-7890, email calon@contoh.test',
      'lagi 0812 3456 7890 dan 0813-1111-2222',
    ]);
    expect(hidden.texts).toEqual([
      'Telepon [TELEPON_1], email [EMAIL_1]',
      'lagi [TELEPON_1] dan [TELEPON_2]',
    ]);
    expect(hidden.count).toBe(3);
    // The model may loosen the brackets' spacing and case; an unknown placeholder stays as written.
    expect(hidden.restore('Hubungi [TELEPON_1] atau [ email_1 ]; bukan [TELEPON_3] atau [NIK_1].')).toBe(
      'Hubungi 0812-3456-7890 atau calon@contoh.test; bukan [TELEPON_3] atau [NIK_1].',
    );
    const other = hidePersonalData(['0813-1111-2222']);
    expect(other.texts).toEqual(['[TELEPON_1]']);
    expect(other.restore('[TELEPON_1] [TELEPON_2]')).toBe('0813-1111-2222 [TELEPON_2]');
  });

  it('reads a long run without spaces in one pass, not once from every character', () => {
    const run = 'nama.panjang_'.repeat(4_500); // about 58 KB with no @, no space
    const started = performance.now();
    expect(hide(run)).toBe(run);
    expect(performance.now() - started).toBeLessThan(1_000);
  });

  it('sends the folded text and counts nothing when nothing was hidden', () => {
    const hidden = hidePersonalData([`tanya${EN_DASH}jawab${ZERO_WIDTH} saja`]);
    expect(hidden.texts).toEqual(['tanya-jawab saja']);
    expect(hidden.count).toBe(0);
  });
});
