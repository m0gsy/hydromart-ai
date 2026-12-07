// AREA-4: a small CSV reader (BOM, CRLF and `;` tolerated, quotes with doubled quotes). No dependency.
export type Csv = { headers: string[]; rows: string[][] };

export function parseCsv(input: string): Csv {
  const src = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const first = src.split(/\r?\n/, 1)[0] ?? '';
  const sep = first.split(';').length > first.split(',').length ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  // Each field is cut out of `src` with slice rather than grown by `field += ch`, which leaves a chain of
  // one-character strings per field and holds a large upload (34,839 rows on 8 Dec 2026) in more heap than its
  // text. `done` holds the quoted parts of a field already closed.
  let done = '';
  let start = 0;
  let quoted = false;
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (quoted) {
      if (ch !== '"') continue;
      if (src[i + 1] === '"') {
        done += src.slice(start, i + 1);
        i += 1;
      } else {
        done += src.slice(start, i);
        quoted = false;
      }
      start = i + 1;
    } else if (ch === '"') {
      done += src.slice(start, i);
      quoted = true;
      start = i + 1;
    } else if (ch === sep || ch === '\n' || ch === '\r') {
      row.push(done + src.slice(start, i));
      done = '';
      if (ch !== sep) {
        if (ch === '\r' && src[i + 1] === '\n') i += 1;
        rows.push(row);
        row = [];
      }
      start = i + 1;
    }
  }
  const last = done + src.slice(start);
  if (last !== '' || row.length) {
    row.push(last);
    rows.push(row);
  }
  const [head = [], ...body] = rows.filter((r) => r.some((c) => c !== ''));
  return { headers: head.map((h) => h.trim()), rows: body.map((r) => r.map((c) => c.trim())) };
}
