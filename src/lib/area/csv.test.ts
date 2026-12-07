import { describe, expect, it } from 'vitest';

import { parseCsv } from './csv';

describe('the CSV reader', () => {
  it('reads quotes, doubled quotes, separators inside quotes, CRLF, a BOM and a last line without a newline', () => {
    const csv = '\uFEFFa,b,c\r\n"x, y","say ""hi""",plain\r\n" sp ",ab"cd"ef,\n\r\nlast,1,2';
    expect(parseCsv(csv)).toEqual({
      headers: ['a', 'b', 'c'],
      rows: [
        ['x, y', 'say "hi"', 'plain'],
        ['sp', 'abcdef', ''],
        ['last', '1', '2'],
      ],
    });
  });

  it('ends a line at a lone CR, and keeps a quote that never closes to the end of the text', () => {
    expect(parseCsv('a,b\r1,2\r"x,y\n3')).toEqual({ headers: ['a', 'b'], rows: [['1', '2'], ['x,y\n3']] });
  });

  it('takes ; as the separator when the header has more of them', () => {
    expect(parseCsv('a;b\n1,5;2\n')).toEqual({ headers: ['a', 'b'], rows: [['1,5', '2']] });
  });
});
