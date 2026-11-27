// AREA-5: GET /wilayah/unduh?depot=&bulan= : sheets 06 to 10 as one .xlsx. The person's own token
// reads hydromart, so what is in the file is what the page shows them. Every download is logged
// before any byte leaves; a failing log means no file.
import { teamAccess } from '@/lib/agents/access';
import { logWork } from '@/lib/agents/spend';
import { loadBook, parseParams } from '@/lib/area/wilayah';
import { buildWilayahWorkbook } from '@/lib/area/wilayah-xlsx';
import { requireSession } from '@/lib/auth/session';
import { prisma } from '@/lib/db';
import { readerFor, Run } from '@/lib/read/load';

export const dynamic = 'force-dynamic';

const MAX_BYTES = 10 * 1024 * 1024;
const GAP_MS = 10_000;
/** The last download of each person: one every 10 seconds (in memory, per process). */
const last = new Map<string, number>();

const plain = (body: string, status: number, headers: Record<string, string> = {}) =>
  new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', ...headers } });

export async function GET(req: Request): Promise<Response> {
  const session = await requireSession('/wilayah');
  const access = await teamAccess(session.token);
  if (access.kind === 'unavailable') return plain('Akses tidak bisa dibaca sekarang. Coba lagi.', 503);
  if (access.kind !== 'ok' || !access.read) return plain('Peran Anda tidak boleh mengunduh data wilayah.', 403);

  const now = Date.now();
  const prev = last.get(session.sub);
  if (prev !== undefined && now - prev < GAP_MS) {
    return plain('Tunggu sebentar sebelum mengunduh lagi.', 429, { 'retry-after': String(Math.ceil((GAP_MS - (now - prev)) / 1000)) });
  }
  last.set(session.sub, now);
  if (last.size > 1000) for (const [k, t] of last) if (now - t >= GAP_MS) last.delete(k);

  const p = parseParams(Object.fromEntries(new URL(req.url).searchParams), now);
  const { reader } = readerFor(session);
  const book = await loadBook(new Run(reader, now, session.role, '/wilayah'), prisma, p);
  if (!book) return plain('Belum ada data pasar.', 404);

  const wb = await buildWilayahWorkbook(book);
  const bytes = new Uint8Array(await wb.xlsx.writeBuffer());
  if (bytes.byteLength > MAX_BYTES) return plain('Berkas terlalu besar; pilih satu depot.', 413);

  const { sh } = book;
  const rows = book.levels.kecamatan.rows.length + book.levels.kelurahan.rows.length + book.levels.sel.rows.length;
  try {
    await logWork(prisma, {
      agentId: 'wilayah-unduh',
      kind: 'UNDUH_WILAYAH',
      outcome: 'SELESAI',
      summary: `depot=${sh.depot === undefined ? 'SEMUA' : sh.depot === '' ? 'LUAR' : sh.depot} bulan=${sh.bulan} dataset=${sh.dataset.id} asumsi=${sh.a.version ?? 0} baris=${rows} peran=${session.role} oleh=${session.sub}`,
    });
  } catch {
    return plain('Unduhan dibatalkan: catatan audit gagal. Tidak ada berkas yang dibuat.', 503);
  }
  const name = `wilayah-${sh.depot === undefined ? 'jaringan' : sh.depot === '' ? 'luar' : sh.depot}-${sh.bulan}.xlsx`;
  return new Response(bytes, {
    status: 200,
    headers: {
      'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'content-disposition': `attachment; filename="${name}"`,
      'cache-control': 'no-store',
    },
  });
}
