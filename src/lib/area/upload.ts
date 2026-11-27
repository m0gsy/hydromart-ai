// AREA-4: the monthly upload of the AREA-T pair, and the choice of which upload is current.
// Everything is read once from memory, checked in market-file.ts (the PII guard first), and only
// then written in one transaction: no half dataset can exist. Uploads are never deleted from the
// screen (the grants forbid it); a wrong one is corrected by making an older one current again.
import { createHash } from 'node:crypto';

import type { Prisma, PrismaClient } from '@/generated/prisma/client';
import type { TeamAccess } from '@/lib/agents/rules';

import { fail, type Result } from './labels';
import { parseMarketFiles } from './market-file';

export type Who = { sub: string; role: string };
const MB = 1024 * 1024;
export const LIMITS = { csv: 15 * MB, meta: 256 * 1024, laporan: MB } as const;
const CHUNK = 5000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LEVEL = { KECAMATAN: 'KECAMATAN', KELURAHAN: 'KELURAHAN', CELL1KM: 'CELL1KM' } as const;

const lock = (tx: Prisma.TransactionClient) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('market-current'))`;

type Upload = { csv: Blob | null; meta: Blob | null; laporan: Blob | null };

/** Whether a Blob is within 1 byte and its limit; `null` is a file not chosen. */
const within = (b: Blob | null, max: number) => b !== null && b.size >= 1 && b.size <= max;

export async function uploadMarket(db: PrismaClient, who: Who, access: TeamAccess, files: Upload): Promise<Result> {
  if (!access.manage) return fail('NOT_ALLOWED');
  const { csv, meta, laporan } = files;
  if (!csv || !meta || csv.size === 0 || meta.size === 0) return fail('NO_FILE');
  if (csv.size > LIMITS.csv || meta.size > LIMITS.meta) return fail('TOO_BIG');
  const report = laporan && laporan.size > 0 ? laporan : null;
  if (report && !within(report, LIMITS.laporan)) return fail('TOO_BIG');

  const csvBytes = Buffer.from(await csv.arrayBuffer());
  const text = (b: Buffer) => b.toString('utf8');
  const parsed = parseMarketFiles({
    csv: text(csvBytes),
    meta: text(Buffer.from(await meta.arrayBuffer())),
    laporan: report ? text(Buffer.from(await report.arrayBuffer())) : null,
  });
  if (!parsed.ok) {
    const { error, ...detail } = parsed.fail;
    return fail(error, detail);
  }
  const d = parsed.data;

  const sha = createHash('sha256').update(csvBytes).digest('hex');
  if (await db.marketDataset.findUnique({ where: { csvSha256: sha }, select: { id: true } })) return fail('DUPLICATE');

  try {
    await db.$transaction(
      async (tx) => {
        await lock(tx);
        const ds = await tx.marketDataset.create({
          data: {
            period: d.period,
            runDate: d.runDate,
            release: d.release,
            generatedAt: d.generatedAt,
            csvSha256: sha,
            rowCount: d.rowCount,
            counts: d.counts, // the five whitelisted counts, built in market-file.ts
            bbox: d.bbox ?? undefined,
            attributions: d.attributions,
            thirdPartyCostIdr: d.thirdPartyCostIdr,
            runReport: (d.runReport ?? undefined) as Prisma.InputJsonValue | undefined,
            uploadedBy: who.sub,
            uploadedByRole: access.role,
          },
        });
        for (let i = 0; i < d.rows.length; i += CHUNK) {
          await tx.marketRow.createMany({
            data: d.rows.slice(i, i + CHUNK).map((r) => ({ ...r, level: LEVEL[r.level], datasetId: ds.id })),
            skipDuplicates: false,
          });
        }
        await tx.marketCurrent.upsert({
          where: { id: 1 },
          create: { id: 1, datasetId: ds.id, changedBy: who.sub },
          update: { datasetId: ds.id, changedBy: who.sub, changedAt: new Date() },
        });
      },
      { timeout: 120_000, maxWait: 10_000 },
    );
  } catch (e) {
    // Two people uploading the same file at once: the unique hash lets one through.
    if (typeof e === 'object' && e !== null && 'code' in e && e.code === 'P2002') return fail('DUPLICATE');
    throw e;
  }
  return { ok: true, done: 'UPLOADED', detail: { periode: d.period } };
}

/** Makes an earlier upload the current one again: the correction for a wrong upload. */
export async function setCurrent(db: PrismaClient, who: Who, access: TeamAccess, datasetId: string): Promise<Result> {
  if (!access.manage) return fail('NOT_ALLOWED');
  if (!UUID.test(datasetId)) return fail('NO_DATASET');
  const found = await db.$transaction(async (tx) => {
    await lock(tx);
    const ds = await tx.marketDataset.findUnique({ where: { id: datasetId }, select: { id: true, period: true } });
    if (!ds) return null;
    await tx.marketCurrent.upsert({
      where: { id: 1 },
      create: { id: 1, datasetId: ds.id, changedBy: who.sub },
      update: { datasetId: ds.id, changedBy: who.sub, changedAt: new Date() },
    });
    return ds;
  });
  return found ? { ok: true, done: 'CURRENT_SET', detail: { periode: found.period } } : fail('NO_DATASET');
}
