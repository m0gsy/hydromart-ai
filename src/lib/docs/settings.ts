// AI-24a: the per-entity numbers of the documents (doc_settings). Quote validity is used now; the due days, PPN and the
// tax identity are read by AI-25 (invoices). Edited by SUPER_ADMIN or Finance only, inside the caller's legal entities.
import type { PrismaClient } from '@/generated/prisma/client';
import { withLegalEntities } from '@/lib/legal-entity-scope';

import type { DocError } from './labels';

const EDITORS: readonly string[] = ['SUPER_ADMIN', 'FINANCE'];
export const mayEditDocSettings = (role: string): boolean => EDITORS.includes(role);

export type DocSettingsInput = { quoteValidDays: number; invoiceDueDays: number; ppnBp: number; isPkp: boolean; npwp: string; legalAddress: string; invoicePrefix: string };
export const DEFAULT_SETTINGS: DocSettingsInput = { quoteValidDays: 14, invoiceDueDays: 14, ppnBp: 0, isPkp: false, npwp: '', legalAddress: '', invoicePrefix: '' };

const within = (n: number, lo: number, hi: number) => Number.isInteger(n) && n >= lo && n <= hi;

/** The input the database would take, or null. */
export function settingsProblem(i: DocSettingsInput): DocError | null {
  const npwp = i.npwp.trim();
  const address = i.legalAddress.trim();
  const prefix = i.invoicePrefix.trim();
  return within(i.quoteValidDays, 7, 30) && within(i.invoiceDueDays, 3, 30) && within(i.ppnBp, 0, 2000) && npwp.length <= 40 && address.length <= 300 && (prefix === '' || /^[A-Z]{3,5}$/.test(prefix)) ? null : 'BAD_SETTINGS';
}

export async function getDocSettings(db: PrismaClient, entityIds: readonly string[], entityId: string): Promise<DocSettingsInput> {
  const r = await withLegalEntities(db, entityIds, (tx) => tx.docSettings.findUnique({ where: { legalEntityId: entityId } }));
  return r ? { quoteValidDays: r.quoteValidDays, invoiceDueDays: r.invoiceDueDays, ppnBp: r.ppnBp, isPkp: r.isPkp, npwp: r.npwp ?? '', legalAddress: r.legalAddress ?? '', invoicePrefix: r.invoicePrefix ?? '' } : DEFAULT_SETTINGS;
}

export async function saveDocSettings(
  db: PrismaClient,
  entityIds: readonly string[],
  actor: string,
  role: string,
  entityId: string,
  input: DocSettingsInput,
  now: Date = new Date(),
): Promise<{ ok: true } | { ok: false; error: DocError }> {
  if (!mayEditDocSettings(role)) return { ok: false, error: 'NOT_ALLOWED' };
  if (!entityIds.includes(entityId)) return { ok: false, error: 'NO_PROSPECT' };
  const bad = settingsProblem(input);
  if (bad) return { ok: false, error: bad };
  const data = { ...input, npwp: input.npwp.trim() || null, legalAddress: input.legalAddress.trim() || null, invoicePrefix: input.invoicePrefix.trim() || null, updatedBy: actor, updatedAt: now };
  await withLegalEntities(db, entityIds, (tx) => tx.docSettings.upsert({ where: { legalEntityId: entityId }, create: { legalEntityId: entityId, ...data }, update: data }));
  return { ok: true };
}
