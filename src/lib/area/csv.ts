// AREA-4: a small CSV reader (BOM, CRLF and `;` tolerated, quotes with doubled quotes). No dependency.
export type Csv = { headers: string[]; rows: string[][] };

export function parseCsv(input: string): Csv {
  const src = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const first = src.split(/\r?\n/, 1)[0] ?? '';
  const sep = first.split(';').length > first.split(',').length ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i += 1;
      row.push(field);
      field = '';
      rows.push(row);
      row = [];
    } else field += ch;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  const [head = [], ...body] = rows.filter((r) => r.some((c) => c !== ''));
  return { headers: head.map((h) => h.trim()), rows: body.map((r) => r.map((c) => c.trim())) };
}
