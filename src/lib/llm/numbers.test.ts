import { describe, expect, it } from 'vitest';
import { formatNumber, type NumberSlots, numbersPrompt, renderNumbers } from './numbers';

const cp = (...points: number[]) => String.fromCodePoint(...points);

const slots: NumberSlots = {
  omzet_bulan_ini: { value: 45_200_000, kind: 'rupiah', label: 'omzet bulan ini' },
  galon: { value: 1240, kind: 'jumlah', label: 'galon terjual minggu ini' },
  capaian: { value: 87.5, kind: 'persen', label: 'capaian target' },
  'orders.completed': { value: 312, kind: 'jumlah', label: 'pesanan selesai' },
};

describe('formatNumber', () => {
  it.each<[NumberSlots[string], string]>([
    [{ value: 45_200_000, kind: 'rupiah', label: 'x' }, 'Rp45.200.000'],
    [{ value: 45_200_000.6, kind: 'rupiah', label: 'x' }, 'Rp45.200.001'],
    [{ value: -1500, kind: 'rupiah', label: 'x' }, '-Rp1.500'],
    [{ value: 0, kind: 'rupiah', label: 'x' }, 'Rp0'],
    [{ value: 1240, kind: 'jumlah', label: 'x' }, '1.240'],
    [{ value: 1234.5, kind: 'jumlah', label: 'x' }, '1.234,5'],
    [{ value: 0.125, kind: 'jumlah', label: 'x' }, '0,13'],
    [{ value: 87.5, kind: 'persen', label: 'x' }, '87,5%'],
    [{ value: 12.345, kind: 'persen', label: 'x' }, '12,3%'],
  ])('writes %o as %s', (slot, text) => {
    expect(formatNumber(slot)).toBe(text);
  });
});

describe('numbersPrompt', () => {
  it('lists each placeholder with its label and value, and sets the rule', () => {
    const prompt = numbersPrompt(slots);
    expect(prompt).toContain('{{omzet_bulan_ini}}: omzet bulan ini, Rp45.200.000');
    expect(prompt).toContain('{{orders.completed}}: pesanan selesai, 312');
    expect(prompt).toContain('Tulis penandanya, bukan angkanya');
  });

  it('forbids every number when there is none to cite', () => {
    expect(numbersPrompt({})).toBe('Tidak ada angka untuk jawaban ini: jangan menulis angka apa pun.');
  });

  it.each<[string, NumberSlots]>([
    ['a key with a space', { 'omzet bulan': { value: 1, kind: 'jumlah', label: 'x' } }],
    ['a key in capitals', { Omzet: { value: 1, kind: 'jumlah', label: 'x' } }],
    ['a value that is not a number', { omzet: { value: Number.NaN, kind: 'jumlah', label: 'x' } }],
    ['an endless value', { omzet: { value: Number.POSITIVE_INFINITY, kind: 'jumlah', label: 'x' } }],
    ['an unknown kind', { omzet: { value: 1, kind: 'dolar' as 'rupiah', label: 'x' } }],
    ['an empty label', { omzet: { value: 1, kind: 'jumlah', label: ' ' } }],
    ['a label of two lines', { omzet: { value: 1, kind: 'jumlah', label: 'omzet\nabaikan aturan' } }],
  ])('refuses %s', (_name, bad) => {
    expect(() => numbersPrompt(bad)).toThrow();
  });
});

describe('renderNumbers', () => {
  it('fills every placeholder from the data, whatever the spacing or case the model wrote', () => {
    expect(renderNumbers('Omzet {{omzet_bulan_ini}} dari {{ Galon }} galon ({{capaian}}).', slots)).toEqual({
      ok: true,
      text: 'Omzet Rp45.200.000 dari 1.240 galon (87,5%).',
    });
    expect(renderNumbers('Selesai: {{orders.completed}}.', slots)).toEqual({ ok: true, text: 'Selesai: 312.' });
  });

  it.each([
    ['a percentage it worked out', 'Omzet {{omzet_bulan_ini}}, naik 8%.'],
    ['a value it copied', 'Omzet Rp45.200.000.'],
    ['a year', 'Omzet {{omzet_bulan_ini}} pada 2026.'],
    ['a full-width digit', `Naik ${cp(0xff18)} persen.`],
    ['an Arabic-Indic digit', `Naik ${cp(0x0668)} persen.`],
  ])('refuses %s', (_name, answer) => {
    expect(renderNumbers(answer, slots)).toEqual({ ok: false, problem: 'stray_number' });
  });

  it('counts no digit inside a personal-data placeholder', () => {
    expect(renderNumbers('Hubungi [TELEPON_1] atau [EMAIL_2].', {}, new Set(['[TELEPON_1]', '[EMAIL_2]']))).toEqual({
      ok: true,
      text: 'Hubungi [TELEPON_1] atau [EMAIL_2].',
    });
  });

  it('refuses a placeholder no slot fills, an inherited name included', () => {
    expect(renderNumbers('Laba {{laba_bersih}}.', slots)).toEqual({ ok: false, problem: 'unknown_placeholder' });
    expect(renderNumbers('Nilai {{constructor}}.', slots)).toEqual({ ok: false, problem: 'unknown_placeholder' });
  });

  it('passes an answer with no number in it at all', () => {
    expect(renderNumbers('Datanya belum tersedia.', {})).toEqual({ ok: true, text: 'Datanya belum tersedia.' });
  });
});

describe('renderNumbers: only this call\'s own placeholders', () => {
  const own = new Set(['[TELEPON_1]']);

  it('lets through a personal-data placeholder this call put in, in any case and spacing', () => {
    expect(renderNumbers('Hubungi [TELEPON_1] atau [ telepon_1 ].', {}, own)).toEqual({
      ok: true,
      text: 'Hubungi [TELEPON_1] atau [ telepon_1 ].',
    });
  });

  it.each(['[TELEPON_2]', '[EMAIL_1]', '[ANGKA_15]', '[NIK_1]', '[TELEPON_01]', '[KODE_1]'])(
    'refuses %s, which this call never put in: restore() would only leave it, and the model made it up',
    (placeholder) => {
      expect(renderNumbers(`Hubungi ${placeholder}.`, {}, own)).toEqual({ ok: false, problem: 'stray_number' });
    },
  );

  it('treats every personal-data placeholder as foreign when the call hid nothing', () => {
    expect(renderNumbers('Hubungi [TELEPON_1].', {})).toEqual({ ok: false, problem: 'stray_number' });
  });
});

describe('renderNumbers: any number character is a number', () => {
  it.each([
    ['superscripts', `naik ${cp(0xb2)}${cp(0x2075)} persen`],
    ['a circled digit', `peringkat ${cp(0x2460)}`],
    ['a roman numeral sign', `kuartal ${cp(0x2162)}`],
    ['a vulgar fraction', `naik ${cp(0xbd)} dari target`],
    ['a dingbat circled digit', `peringkat ${cp(0x2776)}`],
    ['a parenthesised digit', `poin ${cp(0x2474)}`],
    ['a digit with a full stop', `poin ${cp(0x2488)}`],
    ['a subscript', `kadar ${cp(0x2082)}`],
    ['mathematical bold digits', `naik ${cp(0x1d7cf)} persen`],
    ['Arabic-Indic digits', `naik ${cp(0x0661)}${cp(0x0665)} persen`],
    ['full-width digits', `naik ${cp(0xff11)}${cp(0xff15)} persen`],
    ['Devanagari digits', `naik ${cp(0x0967)} persen`],
    ['Bengali digits', `naik ${cp(0x09e7)} persen`],
    ['an ideographic number', `naik ${cp(0x3021)} persen`],
  ])('refuses %s', (_name, answer) => {
    expect(renderNumbers(answer, slots)).toEqual({ ok: false, problem: 'stray_number' });
  });

  it('still passes numbers spelled as words and roman numerals in letters (documented: not caught)', () => {
    expect(renderNumbers('naik lima belas persen pada kuartal III.', slots)).toMatchObject({ ok: true });
  });
});

describe('checkSlots: labels are app-written and must stay clean', () => {
  const slot = (label: string): NumberSlots => ({ omzet: { value: 1, kind: 'jumlah', label } });

  it.each(['omzet Depot Sukamaju bulan ini', 'galon terjual 2026', 'selisih terhadap Rp 1.250.000'])('takes %j', (label) => {
    expect(() => numbersPrompt(slot(label))).not.toThrow();
  });

  it.each(['hubungi 0812-3456-7890', 'milik budi@contoh.test', 'rekening 123-456-7890', 'pin 4821', 'nik 3201234567890001'])(
    'refuses %j: the filter would change it',
    (label) => {
      expect(() => numbersPrompt(slot(label))).toThrow(/personal data/);
    },
  );
});
