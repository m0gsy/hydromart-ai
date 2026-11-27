// AREA-4 tests only: a real AREA-T aggregate pair, made by the merged aggregate() over the tool's
// synthetic fixtures (invented regions and depots), plus a way to change one cell of it.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { aggregate } from '../../../scripts/area/aggregate.mjs';
import { parseDepots } from '../../../scripts/area/depots.mjs';
import { runPipeline } from '../../../scripts/area/pipeline.mjs';
import { parseCsv } from './csv';

const FIX = fileURLToPath(new URL('../../../scripts/area/fixtures/', import.meta.url));
const read = (f: string) => readFileSync(`${FIX}${f}`, 'utf8');
const nd = (f: string) =>
  read(f)
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as object);

export type Pair = { csv: string; meta: Record<string, unknown>; report: Record<string, unknown> };

export function goodPair(): Pair {
  const regions = JSON.parse(read('regions.json')) as { adm3: object[]; adm4: object[] };
  const depots = parseDepots(read('depots.csv'));
  const { businesses, report } = runPipeline({
    overture: nd('overture.ndjson'), osm: nd('osm.ndjson'), fsq: nd('fsq.ndjson'), regions, depots, runDate: '2026-11-27', release: '2026-11-18.0',
  });
  const out = aggregate({
    businesses, depots, regions, runDate: '2026-11-27', generatedAt: '2026-11-27T10:00:00.000Z', release: '2026-11-18.0',
    bbox: { west: 106, south: -7, east: 107, north: -6 },
  });
  return { csv: out.csv as string, meta: out.meta as Record<string, unknown>, report: { ...report, candidateFiles: { 'JKT-01-01.csv': 3 } } as Record<string, unknown> };
}

const quote = (c: string) => (/[,"\r\n]/.test(c) ? `"${c.replaceAll('"', '""')}"` : c);
export const toText = (headers: string[], rows: string[][]) => [headers, ...rows].map((r) => r.map(quote).join(',')).join('\r\n') + '\r\n';

/** The CSV with one edit: `edit(rows, headers)` changes the data rows (without the header) in place. */
export function edited(csv: string, edit: (rows: string[][], headers: string[]) => void): string {
  const { headers, rows } = parseCsv(csv);
  edit(rows, headers);
  return toText(headers, rows);
}

/** Sets one cell of data row `row` (0-based) by column name. */
export const setCell = (csv: string, row: number, column: string, value: string): string =>
  edited(csv, (rows, headers) => {
    (rows[row] as string[])[headers.indexOf(column)] = value;
  });
