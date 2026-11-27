// Minimal CSV in and out. Out: UTF-8 BOM, CRLF, quote a cell when it holds , " or a line break.
const BOM = String.fromCharCode(0xfeff);
const needsQuote = /[,"\r\n]/;

// A cell a spreadsheet would run as a formula gets a leading quote (CSV injection).
const formula = /^[=+\-@\t\r]/;

const cell = (v, exempt) => {
  let s = v === null || v === undefined ? '' : String(v);
  if (!exempt && formula.test(s)) s = `'${s}`;
  return needsQuote.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};

/**
 * @param {string[]} columns @param {Record<string, unknown>[]} rows
 * @param {string[]} [exempt] columns whose values are numbers or E.164 phones, written as they are
 */
export function toCsv(columns, rows, exempt = []) {
  const lines = [columns.join(','), ...rows.map((r) => columns.map((c) => cell(r[c], exempt.includes(c))).join(','))];
  return `${BOM}${lines.join('\r\n')}\r\n`;
}

/** Parse CSV text into rows of objects keyed by the header. A `;` header is read as `;`-separated. */
export function parseCsv(text) {
  const src = text.startsWith(BOM) ? text.slice(1) : text;
  const firstLine = src.split(/\r?\n/, 1)[0] ?? '';
  const sep = firstLine.split(';').length > firstLine.split(',').length ? ';' : ',';
  const rows = [];
  let row = [];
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
  const [header = [], ...body] = rows.filter((r) => r.some((c) => c !== ''));
  const keys = header.map((h) => h.trim());
  return {
    headers: keys,
    rows: body.map((r) => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? '').trim()]))),
  };
}
