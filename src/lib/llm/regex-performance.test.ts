import { describe, expect, it } from 'vitest';
import { renderNumbers } from './numbers';
import { hidePersonalData } from './privacy';

// ReDoS guard (AI-8 review): every pattern in privacy.ts and numbers.ts must read a prompt-sized
// text in time linear in its length. The inputs repeat the start of each pattern up to 64 KiB, the
// most call.ts lets through, so a pattern that rescans from every start position (it took 8 s on
// "eyJ" repeated) fails here. The bound is generous on purpose: a slow CI machine passes, a
// quadratic pattern does not (it is seconds, not tens of milliseconds).
const LIMIT = 64 * 1024;
const BOUND_MS = 200;
const fill = (unit: string) => unit.repeat(Math.ceil(LIMIT / unit.length)).slice(0, LIMIT);
const cp = (...codes: number[]) => String.fromCodePoint(...codes);

const hostile: Record<string, string> = {
  jwt: fill('eyJ'),
  'jwt with hyphen': fill('eyJa-'),
  'jwt two parts': fill('eyJaaaa.aaaa'),
  'jwt dots': fill('eyJaaaa.'),
  token: fill('a1'),
  'token runs of 31': fill(`${'a'.repeat(30)}1 `),
  'token separators': fill('a1/+='),
  email: fill('a@'),
  'email dot': fill('a.@'),
  'email domain': `a@${fill('b.')}`,
  'email labels': `a@${fill('b-b.')}c`,
  'email no local': fill('@a.'),
  'email unicode': fill(`${cp(0xe9)}@${cp(0xe9)}.`),
  'email quoted': fill('"a'),
  'email ip': fill('a@[1:'),
  zero: fill('0 '),
  'zero hyphen': fill('0-'),
  'zero one': fill('0 2 '),
  'sixty two': fill('62 '),
  'bracket zero': fill('(01)'),
  'plus sixty two': fill('+62 '),
  'plus only': fill('+ '),
  brackets: fill('('),
  'close brackets': fill('1)'),
  'bare eight': fill('812 '),
  'bare eight dots': fill('812.'),
  'digit dot': fill('1.'),
  'digit comma': fill('1,'),
  'digit slash': fill('1/'),
  'digit space': fill('1 '),
  'two spaces': fill('12  '),
  'thousands': fill('1.000'),
  'date': fill('08-11-2026 '),
  'date then phone': fill('08-11-2026 0812 3456 7890 '),
  'sixteen': fill('3201 2345 6789 0001 '),
  'sixteen no space': fill('3201234567890001/'),
  'card': fill('4111 1111 1111 1111 1 '),
  'npwp': fill('01.234.567.8-901.000 '),
  'phones': fill('0812-3456-7890 '),
  'phones slash': fill('081234567890/'),
  'long digits': fill('1'),
  'long digits then dot': fill('12345678901234567890.'),
  'letters and digits': fill('a1 '),
  'placeholder like': fill('[ANGKA_'),
  'placeholder spaces': `[${' '.repeat(LIMIT)}`,
  'number placeholder': fill('{{'),
  'number placeholder spaces': fill('{{ '),
  'number placeholder name': `{{a${' '.repeat(LIMIT)}`,
  'number placeholder letters': fill('{{abc'),
  'nfkc expander': fill(cp(0xfdfa)),
  'invisible marks': fill(cp(0x200b)),
  'arabic digits': fill(cp(0x0661)),
  'combining marks': fill(`a${cp(0x0301)}`),
  words: fill('kata '),
  'keyword pin': fill('pin '),
  'keyword pin and filler': fill('pin abcdefghijklmnopqrst '),
  'keyword rek digits': fill('rek 1 '),
  'keyword no rek': fill('no. rek '),
  'keyword va': fill('va1-'),
  'keyword inside words': fill('spin'),
  'tab between digits': fill(`1${cp(9)}`),
  'newlines between digits': fill(`1${cp(10, 10)}`),
  'literal placeholders': fill('[TELEPON_1]'),
  'literal placeholders spaced': fill('[ NIK_1 '),
  'chain': fill('123-'),
  'chain dots': fill('12.345 '),
  'amount chain': fill('1.250.000 '),
  'date chain': fill('24-11-2026 08.30 '),
  'iso chain': fill('2026-11-24 '),
};

describe('every pattern reads 64 KiB of hostile text in linear time', () => {
  it.each(Object.entries(hostile))('privacy and numbers: %s', (name, text) => {
    const slots = { omzet: { value: 1, kind: 'jumlah' as const, label: 'x' } };
    const start = performance.now();
    const hidden = hidePersonalData([text]);
    renderNumbers(text, slots, hidden.placeholders);
    // NFKC turns each of those characters into eleven: normalising 700 KB is not a pattern's cost.
    expect(performance.now() - start).toBeLessThan(name === 'nfkc expander' ? 4 * BOUND_MS : BOUND_MS);
  });
});
