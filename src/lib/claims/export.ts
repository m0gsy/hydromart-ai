// AI-15: the claims handed to the outside legal reviewer, as CSV rows and as print rows. No person's id leaves here.
import type { PrismaClient } from '@/generated/prisma/client';

import { CATEGORY_LABEL, LEGAL_LABEL, SOURCE_LABEL, STATUS_LABEL } from './labels';
import { legalOf } from './read';

export const EXPORT_CAP = 2000;
const BATCH = 500;

/** One CSV cell: a leading = + - @ (or tab/CR) is neutralised so a spreadsheet never runs it as a formula. */
export function csvCell(v: string | number | null): string {
  let s = v === null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

export type ExportRow = {
  id: string; category: string; text: string; sourceKind: string; sourceRef: string; sourceSha256: string; prospectus: string; figureKey: string;
  validFrom: string; validTo: string; status: string; legal: string; legalCode: string; usedIn: number; replacedBy: string;
};

/**
 * Claims of one status (default approved); `open` keeps those not cleared by a legal review on `day`. The legal state is computed,
 * so the filter runs per batch and the cap counts kept rows; `truncated` says more existed than the cap.
 */
export async function exportRows(db: Pick<PrismaClient, 'claim'>, o: { status?: string; open: boolean; day: string }): Promise<{ rows: ExportRow[]; truncated: boolean }> {
  const kept: ExportRow[] = [];
  for (let skip = 0; kept.length <= EXPORT_CAP; skip += BATCH) {
    const batch = await db.claim.findMany({
      where: { status: (o.status ?? 'APPROVED') as never },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      skip,
      take: BATCH,
      select: {
        id: true, category: true, text: true, sourceKind: true, sourceRef: true, sourceSha256: true, validFrom: true, validTo: true, status: true, figureKey: true,
        prospectusVersion: { select: { label: true } },
        replacedBy: { where: { status: 'APPROVED' }, select: { id: true } },
        _count: { select: { content: true } },
        legalItems: { select: { outcome: true, review: { select: { reviewedOn: true, recordedAt: true, validUntil: true } } } },
      },
    });
    for (const c of batch) {
      const state = legalOf(c, o.day);
      if (o.open && state === 'CLEARED') continue;
      kept.push({
        id: c.id,
        category: CATEGORY_LABEL[c.category] ?? c.category,
        text: c.text,
        sourceKind: SOURCE_LABEL[c.sourceKind] ?? c.sourceKind,
        sourceRef: c.sourceRef,
        sourceSha256: c.sourceSha256 ?? '',
        prospectus: c.prospectusVersion?.label ?? '',
        figureKey: c.figureKey ?? '',
        validFrom: c.validFrom,
        validTo: c.validTo ?? '',
        status: STATUS_LABEL[c.status] ?? c.status,
        legal: LEGAL_LABEL[state] ?? state,
        legalCode: state,
        usedIn: c._count.content,
        replacedBy: c.replacedBy.map((r) => r.id).join(' '),
      });
    }
    if (batch.length < BATCH) break;
  }
  return { rows: kept.slice(0, EXPORT_CAP), truncated: kept.length > EXPORT_CAP };
}

const HEAD = ['id', 'kategori', 'teks', 'sumber_jenis', 'sumber_ref', 'sumber_sha256', 'versi_prospektus', 'kunci_angka', 'berlaku_dari', 'berlaku_sampai', 'status', 'status_hukum', 'dipakai_di_jumlah', 'diganti_oleh'];

/** UTF-8 CSV with a byte order mark so Excel reads the Indonesian text right; CRLF lines. */
export function toCsv(rows: readonly ExportRow[]): string {
  const lines = rows.map((r) => [r.id, r.category, r.text, r.sourceKind, r.sourceRef, r.sourceSha256, r.prospectus, r.figureKey, r.validFrom, r.validTo, r.status, r.legal, r.usedIn, r.replacedBy].map(csvCell).join(','));
  return String.fromCharCode(0xfeff) + [HEAD.join(','), ...lines].join('\r\n') + '\r\n';
}
