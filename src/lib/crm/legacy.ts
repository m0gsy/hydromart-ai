// AI-13d / D10: the one-time import of the open franchise applications of hydromart (contract
// section 5) into the CRM. hydromart's copies are not touched here: they are deleted later by a
// reviewed one-shot, after a dry-run, matching counts and the owner's confirmation. The amount an
// applicant wrote is turned into a capital RANGE and never stored.
import type { CapitalRange, ProspectStage } from '@/generated/prisma/client';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { TIMEOUT_MS } from '@/lib/read/client';

import { apiUrlFor } from './access';
import { CONSENT_SOURCE_FORM } from './consent';
import { createProspect, type Ctx } from './service';

export type LegacyStage = 'PENDING' | 'DOC_VERIFICATION' | 'SURVEY';
export type LegacyApp = {
  id: string;
  stage: LegacyStage;
  applicantName: string;
  applicantPhoneE164: string | null;
  city: string;
  province: string;
  proposedName: string | null;
  investmentAmountIdr: number | null;
  firstSource: string | null;
  privacyConsentVersion: string | null;
  submittedAt: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STAGES: LegacyStage[] = ['PENDING', 'DOC_VERIFICATION', 'SURVEY'];
const MAX_APPS = 5000;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown, max: number): string | null => (typeof v === 'string' && v.length <= max ? v : null);

/** One application as the contract writes it, or null when it does not. */
function readApp(v: unknown): LegacyApp | null {
  if (!isObject(v)) return null;
  const { id, stage, applicantName, applicantPhoneE164, city, province, proposedName, investmentAmountIdr, privacyConsentVersion, submittedAt } = v;
  if (typeof id !== 'string' || !UUID.test(id) || !STAGES.includes(stage as LegacyStage)) return null;
  if (typeof applicantName !== 'string' || typeof city !== 'string' || typeof province !== 'string') return null;
  if (applicantPhoneE164 !== null && typeof applicantPhoneE164 !== 'string') return null;
  if (investmentAmountIdr !== null && (typeof investmentAmountIdr !== 'number' || !Number.isFinite(investmentAmountIdr) || investmentAmountIdr < 0)) return null;
  if (typeof submittedAt !== 'string' || Number.isNaN(Date.parse(submittedAt))) return null;
  return {
    id: id.toLowerCase(),
    stage: stage as LegacyStage,
    applicantName,
    applicantPhoneE164: applicantPhoneE164 as string | null,
    city,
    province,
    proposedName: text(proposedName, 200),
    investmentAmountIdr: investmentAmountIdr as number | null,
    firstSource: text(v.firstSource, 100),
    privacyConsentVersion: text(privacyConsentVersion, 100),
    submittedAt,
  };
}

export type LegacyRead = { kind: 'ok'; apps: LegacyApp[]; dropped: number } | { kind: 'forbidden' } | { kind: 'unavailable' };

/** The open applications, oldest first. One attempt, a timeout; an entry that breaks the contract is dropped and counted. */
export async function fetchLegacy(token: string, opts: { apiUrl?: string; fetchImpl?: typeof fetch; timeoutMs?: number } = {}): Promise<LegacyRead> {
  const apiUrl = opts.apiUrl ?? process.env.HYDROMART_API_URL;
  if (!apiUrl) return { kind: 'unavailable' };
  try {
    const res = await (opts.fetchImpl ?? fetch)(apiUrlFor(apiUrl, '/depot/api/v1/ai/crm/legacy-applications'), {
      headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(opts.timeoutMs ?? TIMEOUT_MS),
    });
    if (res.status === 403) return { kind: 'forbidden' };
    if (!res.ok) return { kind: 'unavailable' };
    const body: unknown = await res.json().catch(() => null);
    const list = isObject(body) ? body.applications : null;
    if (!Array.isArray(list) || list.length > MAX_APPS) return { kind: 'unavailable' };
    const apps = list.map(readApp);
    return { kind: 'ok', apps: apps.filter((a): a is LegacyApp => a !== null), dropped: apps.filter((a) => a === null).length };
  } catch {
    return { kind: 'unavailable' };
  }
}

/** The range an amount falls in. The amount itself goes no further. */
export function capitalRangeOf(amountIdr: number | null): CapitalRange {
  if (amountIdr === null || !Number.isFinite(amountIdr) || amountIdr < 0) return 'UNKNOWN';
  if (amountIdr < 100_000_000) return 'UNDER_100M';
  if (amountIdr < 250_000_000) return 'R100_250M';
  if (amountIdr < 500_000_000) return 'R250_500M';
  if (amountIdr <= 1_000_000_000) return 'R500M_1B';
  return 'OVER_1B';
}

/** PENDING is a new lead; an application already in verification or survey is qualified. */
export const stageOf = (s: LegacyStage): Extract<ProspectStage, 'NEW' | 'QUALIFIED'> => (s === 'PENDING' ? 'NEW' : 'QUALIFIED');

export type Preview = { total: number; byStage: Record<LegacyStage, number>; already: number; importable: number };

/** The dry run: how many there are per stage, how many are in the CRM already, how many an import would add. */
export async function previewLegacy(ctx: Pick<Ctx, 'db' | 'legalEntityIds'>, apps: LegacyApp[]): Promise<Preview> {
  const have = await importedIds(ctx, apps);
  const byStage: Record<LegacyStage, number> = { PENDING: 0, DOC_VERIFICATION: 0, SURVEY: 0 };
  for (const a of apps) byStage[a.stage] += 1;
  const already = apps.filter((a) => have.has(a.id)).length;
  return { total: apps.length, byStage, already, importable: apps.length - already };
}

async function importedIds(ctx: Pick<Ctx, 'db' | 'legalEntityIds'>, apps: LegacyApp[]): Promise<Set<string>> {
  if (apps.length === 0) return new Set();
  const rows = await withLegalEntities(ctx.db, ctx.legalEntityIds, (tx) =>
    tx.prospect.findMany({ where: { legacyApplicationId: { in: apps.map((a) => a.id) } }, select: { legacyApplicationId: true } }),
  );
  return new Set(rows.map((r) => r.legacyApplicationId as string));
}

export type ImportCounts = { imported: number; alreadyImported: number; noPhone: number; duplicatePhone: number; invalid: number; failed: number };

/**
 * Creates a calon mitra for every application not imported yet, one at a time (a failure of one
 * is counted and the rest go on). Idempotent on legacyApplicationId: a second run adds only what
 * is new. The importer is the PIC; a number is consented only when the applicant saw a privacy
 * policy version.
 */
export async function importLegacy(ctx: Ctx, legalEntityId: string, apps: LegacyApp[]): Promise<ImportCounts> {
  const counts: ImportCounts = { imported: 0, alreadyImported: 0, noPhone: 0, duplicatePhone: 0, invalid: 0, failed: 0 };
  const have = await importedIds(ctx, apps);
  for (const a of apps) {
    if (have.has(a.id)) {
      counts.alreadyImported += 1;
      continue;
    }
    if (!a.applicantPhoneE164) {
      counts.noPhone += 1;
      continue;
    }
    const version = a.privacyConsentVersion;
    try {
      const r = await createProspect(ctx, {
        legalEntityId,
        fullName: a.applicantName.trim().slice(0, 120),
        city: a.city.trim().slice(0, 80),
        province: a.province.trim().slice(0, 80) || undefined,
        capitalRange: capitalRangeOf(a.investmentAmountIdr),
        source: 'LEGACY_APPLICATION',
        phones: [{ number: a.applicantPhoneE164, consent: version ? { source: CONSENT_SOURCE_FORM, version } : undefined }],
        legacyApplicationId: a.id,
        formConsentVersion: version ?? undefined,
        formConsentAt: version ? new Date(a.submittedAt) : undefined,
        initialStage: stageOf(a.stage),
        stageNote: 'impor lamaran lama',
      });
      if (r.ok) counts.imported += 1;
      else if ('duplicateOf' in r) counts.duplicatePhone += 1;
      else if (r.error === 'PHONE_INVALID') counts.noPhone += 1;
      else counts.invalid += 1;
    } catch (error) {
      // A run racing this one may have imported it a moment ago: that is not a failure.
      console.error('calon mitra: an application could not be imported', (error as Error)?.name);
      if ((await importedIds(ctx, [a])).has(a.id)) counts.alreadyImported += 1;
      else counts.failed += 1;
    }
  }
  return counts;
}
