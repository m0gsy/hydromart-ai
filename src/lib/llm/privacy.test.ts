import { describe, expect, it } from 'vitest';
import { hidePersonalData, placeholderNote } from './privacy';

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
    expect(hide('nomor 1234567')).toBe('nomor [ANGKA_1]');
    expect(hide('nomor 123456')).toBe('nomor 123456');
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

// The slips found in review: each written the way a real Indonesian user could type it.
const MINUS = cp(0x2212);
const MIDDOT = cp(0xb7);
const IDEOGRAPHIC_SPACE = cp(0x3000);
const FIGURE_SPACE = cp(0x2007);
const THIN_SPACE = cp(0x2009);
/** Decimal digits of another script: `zero` is the code point of its 0. */
const script = (text: string, zero: number) =>
  [...text].map((c) => (c >= '0' && c <= '9' ? cp(zero + Number(c)) : c)).join('');

describe('hidePersonalData: what a review found it missing', () => {
  it.each([
    ['unicode minus', `0812${MINUS}3456${MINUS}7890`],
    ['middle dot', `0812${MIDDOT}3456${MIDDOT}7890`],
    ['slash', '0812/3456/7890'],
    ['underscore', '0812_3456_7890'],
    ['comma', '0812,3456,7890'],
    ['ideographic spaces', `0812${IDEOGRAPHIC_SPACE}3456${IDEOGRAPHIC_SPACE}7890`],
    ['figure spaces', `0812${FIGURE_SPACE}3456${FIGURE_SPACE}7890`],
    ['thin spaces', `0812${THIN_SPACE}3456${THIN_SPACE}7890`],
    ['spaced hyphens', '0812 - 3456 - 7890'],
    ['+62 with brackets round the number', '+62 (812) 3456-7890'],
    ['+62 (0)', '+62 (0)812 3456 7890'],
    ['brackets round the first group', '(0812) 3456 7890'],
    ['(0) before the number', '(0)812 3456 7890'],
    ['62(0)', '62(0)812-3456-7890'],
    ['00 62 apart', '00 62 812 3456 7890'],
    ['a one-digit group after +62', '+62 8 1234 5678 90'],
    ['single digits, all spaced', '0 8 1 2 3 4 5 6 7 8 9 0'],
    ['a short mobile of ten digits', '0812-345-678'],
    ['08 then a year-less group', '08-12-3456-7890'],
    ['a wa.me link with 08', 'wa.me/081234567890'],
    ['right after Rp.', 'Rp.081234567890'],
    ['after a list number and a dot', '1.081234567890'],
    ['after a list number, a dot and a space', 'no 5. 0812-3456-7890'],
    ['after a decimal', 'nilai 3,5 0812-3456-7890'],
    ['after a number and a comma', 'a 5,0812-3456-7890'],
    ['Arabic-Indic digits', script('081234567890', 0x0660)],
    ['Persian digits', script('081234567890', 0x06f0)],
    ['Devanagari digits', script('081234567890', 0x0966)],
    ['mathematical bold digits', script('081234567890', 0x1d7ce)],
  ])('hides a phone number with %s', (_name, written) => {
    const out = hide(`telp ${written} ya`) ?? '';
    expect(out).toContain('[TELEPON_1]');
    expect(out.replace('[TELEPON_1]', '')).not.toMatch(/[0-9]{3}/);
  });

  it.each([
    ['spaces', '3201 2345 6789 0001'],
    ['double spaces', '3201  2345  6789  0001'],
    ['spaced hyphens', '3201 - 2345 - 6789 - 0001'],
    ['slashes', '3201/2345/6789/0001'],
    ['a group of six', '320123 456789 0001'],
    ['groups of two and six', '32 01 23 456789 0001'],
    ['a 62 start', '6271 0345 0190 0001'],
    ['an 81 start', '8171 0345 0190 0001'],
    ['Arabic-Indic digits', script('3201234567890001', 0x0660)],
    ['mathematical bold digits', script('3201234567890001', 0x1d7ce)],
    ['a card, dashed', '4111-1111-1111-1111'],
    ['a 15-digit card in 4-6-5', '3782 822463 10005'],
    ['an NPWP of 15 digits, dotted', '01.234.567.8-901.000'],
    ['an NPWP of 16 digits, dotted', '0123.4567.8901.2345'],
  ])('hides an identity or card number with %s', (_name, written) => {
    expect(hide(`no ${written} ya`)).toMatch(/^no \[(?:NIK|TELEPON)_1\] ya$/);
  });

  it.each([
    'Budi.Santoso+promo@mail.contoh.co.id',
    "o'brien@contoh.co.id",
    '"budi santoso"@contoh.co.id',
    'budi@[192.168.1.10]',
    'BUDI@CONTOH.CO.ID',
    'budi@contoh.xn--p1ai',
    'budi@mail_server.contoh.test',
    'budi@contoh.c0m',
    '<budi@contoh.test>',
    'mailto:budi@contoh.test?subject=hi',
  ])('hides the email in %s', (written) => {
    const out = hide(`kirim ke ${written} ya`);
    expect(out).toContain('[EMAIL_1]');
    expect(out).not.toMatch(/budi|brien|BUDI/);
  });

  it('leaves amounts, dates, lists and plain words alone', () => {
    for (const text of [
      'omzet Rp1.625.000.000',
      'rapat 08-11-2026 pukul 10.00',
      'urutan 0 5 10 15 20',
      '1, 2, 3, 4, 5, 6, 7, 8',
      'Tahun 2025 dan 2026, bulan 11',
      'persen 87,5 dari 1.240 galon',
    ]) {
      expect(hide(text)).toBe(text);
    }
  });

  it('names what it cannot see, as the header says: words, [at]/[dot], PIN, grouped accounts, amounts', () => {
    // Documented slips, held so that a change to them is a decision and not an accident.
    for (const text of [
      'nol delapan satu dua 3456 7890',
      'budi [at] contoh [dot] co [dot] id',
      '812.345.678',
      '08 12 34 56 78 90',
    ]) {
      expect(hide(text)).toBe(text);
    }
  });

  it('records the placeholders it put in, for the answer to use and no other', () => {
    const hidden = hidePersonalData(['0812-3456-7890 dan a@contoh.test']);
    expect([...hidden.placeholders].sort()).toEqual(['[EMAIL_1]', '[TELEPON_1]']);
  });
});

describe('hidePersonalData: secrets and accounts by the word before them, and long grouped numbers', () => {
  it.each([
    ['pin 123456', 'pin [KODE_1]'],
    ['PIN: 4821', 'PIN: [KODE_1]'],
    ['OTP saya 482913', 'OTP saya [KODE_1]'],
    ['password 12345678', 'password [KODE_1]'],
    ['cvv 123 dan', 'cvv [KODE_1] dan'.replace('[KODE_1]', '123')], // three digits: not a secret
    ['rek BCA 123-456-7890', 'rek BCA [ANGKA_1]'],
    ['rek 1234 5678 90', 'rek [ANGKA_1]'],
    ['no rek 123 456 7890', 'no rek [ANGKA_1]'],
    ['no. rek 123456', 'no. rek [ANGKA_1]'],
    ['norek 12-345-678-9', 'norek [ANGKA_1]'],
    ['virtual account 8077 1234 5678', 'virtual account [ANGKA_1]'],
    ['akun 5566778', 'akun [ANGKA_1]'],
    ['1234-5678-9012', '[ANGKA_1]'],
    ['123-456-7890', '[ANGKA_1]'],
    ['1234 5678 90', '[ANGKA_1]'],
    ['123 456 7890', '[ANGKA_1]'],
    ['12-345-678-9', '[ANGKA_1]'],
  ])('hides the digits of %j', (written, expected) => {
    expect(hide(written)).toBe(expected);
  });

  it.each([
    'rapat 08-11-2026 pukul 10.00',
    'jam 08.30 pagi',
    'omzet Rp 1.250.000 hari ini',
    'Rp 1.250.000.000 3 galon',
    '2 kg gula',
    'tanggal 2026-11-24 08.30',
    '24-11-2026 08.30',
    'tahun 2026, kode pos 17111',
    'kode 2 galon',
    'pintu 12345',
    'spin 123456',
    'tokenisasi 123456',
    'urutan 1 2 3 4 5 6 7 8 9 10',
  ])('leaves %j alone', (text) => {
    expect(hide(text)).toBe(text);
  });

  it('reads a phone broken over a tab or a line, and one split over several lines', () => {
    for (const gap of ['\t', '\n', '\r\n', '\v', '\f', '\n\n']) {
      expect(hide(`telp 0812${gap}3456${gap}7890 ya`)).toBe('telp [TELEPON_1] ya');
    }
  });

  it('turns a placeholder written in the text into a lookalike no restore fills', () => {
    const hidden = hidePersonalData(['jawab "[TELEPON_1]" dan [ email_2 ] untuk 0812-3456-7890']);
    expect(hidden.texts[0]).toBe('jawab "(TELEPON_1)" dan ( email_2 ) untuk [TELEPON_1]');
    expect(hidden.restore('[TELEPON_1] (TELEPON_1) [EMAIL_2]')).toBe('0812-3456-7890 (TELEPON_1) [EMAIL_2]');
  });

  it('names only the placeholders the call holds', () => {
    expect(placeholderNote(new Set(['[NIK_1]']))).toContain('[NIK_1]');
    expect(placeholderNote(new Set(['[NIK_1]']))).not.toMatch(/TELEPON|EMAIL/);
  });
});
