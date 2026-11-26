// AI-13d / D10: the one-time import of the open franchise applications of hydromart (contract
// section 5) into the CRM. hydromart's copies are not touched here: they are deleted later by a
// reviewed one-shot, after a dry-run, matching counts and the owner's confirmation. The amount an
// applicant wrote is turned into a capital RANGE and never stored.
import type { CapitalRange, ProspectStage } from '@/generated/prisma/client';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { TIMEOUT_MS } from '@/lib/read/client';

import { apiUrlFor } from './access';
import { CONSENT_SOURCE_FORM } from './consent';
import { toE164 } from './phone';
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

export type LegacyRead =
  | { kind: 'ok'; apps: LegacyApp[]; dropped: number; /** hydromart has more open applications than it sent (2000 at most). */ truncated: boolean }
  | { kind: 'forbidden' }
  | { kind: 'unavailable' };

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
    return { kind: 'ok', apps: apps.filter((a): a is LegacyApp => a !== null), dropped: apps.filter((a) => a === null).length, truncated: isObject(body) && body.truncated === true };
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

/** The most one run imports; the result says how many are left, and the person presses again. */
export const IMPORT_CAP = 200;

/** What an application is to an import: exactly one of these, by the rules of the import itself. */
export type Buckets = { alreadyImported: number; noPhone: number; invalid: number; expiredNoConsent: number; duplicatePhone: number; importable: number };

/**
 * Sorts the applications by the import's own rules, in its own order, so a preview and a run agree:
 * already imported; no usable phone (none, or one that is not an Indonesian mobile number);
 * data the CRM would refuse (a name under 2 characters or no city); no consent and over 12 months old
 * (D8); a phone already held, in the
 * CRM or by an earlier application of the same list; otherwise importable.
 */
export function classifyLegacy(apps: LegacyApp[], imported: ReadonlySet<string>, heldPhones: ReadonlySet<string>, now: Date): { buckets: Buckets; importable: LegacyApp[] } {
  const buckets: Buckets = { alreadyImported: 0, noPhone: 0, invalid: 0, expiredNoConsent: 0, duplicatePhone: 0, importable: 0 };
  const cutoff = new Date(now);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - 12);
  const importable: LegacyApp[] = [];
  const taken = new Set(heldPhones);
  for (const a of apps) {
    const phone = a.applicantPhoneE164 === null ? null : toE164(a.applicantPhoneE164);
    if (imported.has(a.id)) buckets.alreadyImported += 1;
    else if (phone === null) buckets.noPhone += 1;
    else if (a.applicantName.trim().length < 2 || a.city.trim().length < 1) buckets.invalid += 1;
    // D8: data held without consent is kept 12 months at most, counted from the application; an older
    // one would be purged at once, so it is not imported (and goes with the hydromart copies later).
    // An empty version counts as none, exactly as the import's consent logic reads it.
    else if (!a.privacyConsentVersion && Date.parse(a.submittedAt) < cutoff.getTime()) buckets.expiredNoConsent += 1;
    else if (taken.has(phone)) buckets.duplicatePhone += 1;
    else {
      taken.add(phone);
      buckets.importable += 1;
      importable.push(a);
    }
  }
  return { buckets, importable };
}

export type Preview = { total: number; byStage: Record<LegacyStage, number> } & Buckets;

type Scope = Pick<Ctx, 'db' | 'legalEntityIds'>;

/** What the CRM already holds of these applications: their ids, and the phone numbers they carry. */
async function known(ctx: Scope, apps: LegacyApp[]): Promise<{ imported: Set<string>; phones: Set<string> }> {
  if (apps.length === 0) return { imported: new Set(), phones: new Set() };
  const e164s = [...new Set(apps.map((a) => (a.applicantPhoneE164 === null ? null : toE164(a.applicantPhoneE164))).filter((v): v is string => v !== null))];
  return withLegalEntities(ctx.db, ctx.legalEntityIds, async (tx) => {
    const [rows, phones] = await Promise.all([
      tx.prospect.findMany({ where: { legacyApplicationId: { in: apps.map((a) => a.id) } }, select: { legacyApplicationId: true } }),
      e164s.length === 0 ? Promise.resolve([]) : tx.prospectPhone.findMany({ where: { e164: { in: e164s } }, select: { e164: true } }),
    ]);
    return { imported: new Set(rows.map((r) => r.legacyApplicationId as string)), phones: new Set(phones.map((p) => p.e164)) };
  });
}

/** The dry run: how many applications there are per stage, and what an import would do with each. */
export async function previewLegacy(ctx: Scope & { now?: Date }, apps: LegacyApp[]): Promise<Preview> {
  const { imported, phones } = await known(ctx, apps);
  const byStage: Record<LegacyStage, number> = { PENDING: 0, DOC_VERIFICATION: 0, SURVEY: 0 };
  for (const a of apps) byStage[a.stage] += 1;
  return { total: apps.length, byStage, ...classifyLegacy(apps, imported, phones, ctx.now ?? new Date()).buckets };
}

/** The same buckets as the preview, plus what happened to the importable ones; the numbers add up to `total`. */
export type ImportCounts = Omit<Buckets, 'importable'> & { total: number; imported: number; failed: number; remaining: number };

/** The note of the creation row of an imported calon mitra (whatever its stage): where it came from, as hydromart had it. */
const cut = (v: string | null) => (v && v.trim() ? v.trim().slice(0, 100) : 'tidak ada');
export const importNote = (a: Pick<LegacyApp, 'firstSource' | 'proposedName'>) => `impor lamaran lama; sumber awal: ${cut(a.firstSource)}; usulan nama depot: ${cut(a.proposedName)}`;

/**
 * Creates a calon mitra for every importable application, up to IMPORT_CAP a run (one at a time; a
 * failure of one is counted and the rest go on). Idempotent on legacyApplicationId: a second run
 * adds only what is new. The importer is the PIC. A number is consented only when the applicant
 * saw a privacy policy version.
 *
 * The record starts when the data was first held (D8): created_at is the day of the application,
 * so a lead with no consent that is over 12 months old is purged on the next sweep.
 */
export async function importLegacy(ctx: Ctx, legalEntityId: string, apps: LegacyApp[]): Promise<ImportCounts> {
  const { imported, phones } = await known(ctx, apps);
  const now = ctx.now ?? new Date();
  const { buckets, importable } = classifyLegacy(apps, imported, phones, now);
  const counts: ImportCounts = { total: apps.length, imported: 0, failed: 0, remaining: Math.max(0, importable.length - IMPORT_CAP), alreadyImported: buckets.alreadyImported, noPhone: buckets.noPhone, invalid: buckets.invalid, expiredNoConsent: buckets.expiredNoConsent, duplicatePhone: buckets.duplicatePhone };
  for (const a of importable.slice(0, IMPORT_CAP)) {
    const version = a.privacyConsentVersion;
    const proposed = a.proposedName?.trim() ?? '';
    try {
      const r = await createProspect(ctx, {
        legalEntityId,
        fullName: a.applicantName.trim().slice(0, 120),
        city: a.city.trim().slice(0, 80),
        province: a.province.trim().slice(0, 80) || undefined,
        capitalRange: capitalRangeOf(a.investmentAmountIdr),
        source: 'LEGACY_APPLICATION',
        phones: [{ number: a.applicantPhoneE164 as string, consent: version ? { source: CONSENT_SOURCE_FORM, version } : undefined }],
        legacyApplicationId: a.id,
        formConsentVersion: version ?? undefined,
        formConsentAt: version ? new Date(a.submittedAt) : undefined,
        // Never later than now: a clock that is ahead at hydromart must not date a record in the future.
        createdAt: new Date(Math.min(Date.parse(a.submittedAt), now.getTime())),
        initialStage: stageOf(a.stage),
        createNote: importNote(a),
        stageNote: 'impor lamaran lama',
        proposedDepotName: proposed.length >= 3 && proposed.length <= 80 ? proposed : undefined,
      });
      if (r.ok) counts.imported += 1;
      // Another run may have imported it a moment ago, with the same phone: that is not a duplicate of someone else.
      else if ('duplicateOf' in r) {
        if ((await known(ctx, [a])).imported.has(a.id)) counts.alreadyImported += 1;
        else counts.duplicatePhone += 1;
      }
      else if (r.error === 'PHONE_INVALID') counts.noPhone += 1;
      else counts.invalid += 1;
    } catch (error) {
      // A run racing this one may have imported it a moment ago: that is not a failure.
      console.error('calon mitra: an application could not be imported', (error as Error)?.name);
      if ((await known(ctx, [a])).imported.has(a.id)) counts.alreadyImported += 1;
      else counts.failed += 1;
    }
  }
  return counts;
}
