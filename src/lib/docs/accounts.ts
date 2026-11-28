// AI-25a: the official bank account of a legal entity (the PT), the account an invoice will ask to be paid into.
// Finance (or a manager) writes a version, a different aiTeamManage person approves it, an approved version is never
// edited (a change is a new version and approving it retires the old one in the same transaction). Changing the account
// is the classic invoice fraud, so an approval and a retirement ring the alarm. The database holds the same rules
// (triggers official_account_guard, second-person CHECK, one APPROVED per entity). No LLM is imported (isolation test).
import { createHash } from 'node:crypto';

import type { PrismaClient } from '@/generated/prisma/client';
import { sendAlarm } from '@/lib/alarm';
import type { Who } from '@/lib/agents/control';
import type { TeamAccess } from '@/lib/agents/rules';
import { mayDecideClaim } from '@/lib/claims/rules';
import { withLegalEntities } from '@/lib/legal-entity-scope';

import { invoicesEnabled } from './config';
import type { DocDone, DocError } from './labels';

export type AccountResult = { ok: true; done: DocDone; id: string } | { ok: false; error: DocError };
const fail = (error: DocError): AccountResult => ({ ok: false, error });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOTE_MAX = 300;

export type AccountInput = { bankName: string; accountNumber: string; accountHolder: string; evidenceRef: string; evidenceSha256: string; effectiveFrom: string };
export type Entity = { id: string; name: string };
export type OfficialAccount = { id: string; bankName: string; accountNumber: string; accountHolder: string };

/** Finance enters, and so does a manager (SUPER_ADMIN, Direksi); approving is aiTeamManage only. */
export const mayEnterAccount = (role: string, access: TeamAccess): boolean => role === 'FINANCE' || access.manage;
/** The whole account number is shown to Finance only; everyone else sees the last 4 digits. */
export const maySeeFullAccount = (role: string): boolean => role === 'FINANCE';
export const maskAccount = (n: string): string => `${'*'.repeat(Math.max(0, n.length - 4))}${n.slice(-4)}`;

/** Case, spaces and the dots and commas of "PT." / "P.T." do not matter; the words do. */
const normalName = (s: string): string => s.toLowerCase().replace(/[.,]/g, '').replace(/\s+/g, ' ').trim();
/** A personal account cannot be registered: the holder is the PT's registered name. */
export const holderMatchesEntity = (holder: string, entityName: string): boolean => normalName(holder) !== '' && normalName(holder) === normalName(entityName);

const validDay = (s: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

/** The input the database would take and the holder the PT's name allows, or the reason it would not. */
export function accountProblem(i: AccountInput, entityName: string): DocError | null {
  const sha = i.evidenceSha256.trim();
  const shape =
    /^[0-9]{5,30}$/.test(i.accountNumber) &&
    i.bankName.length >= 2 && i.bankName.length <= 60 &&
    i.accountHolder.length >= 3 && i.accountHolder.length <= 120 &&
    i.evidenceRef.length >= 3 && i.evidenceRef.length <= 200 &&
    (sha === '' || /^[0-9a-f]{64}$/.test(sha)) &&
    validDay(i.effectiveFrom);
  if (!shape) return 'BAD_ACCOUNT';
  return holderMatchesEntity(i.accountHolder, entityName) ? null : 'HOLDER_MISMATCH';
}

const clean = (i: AccountInput): AccountInput => ({
  bankName: i.bankName.trim(),
  accountNumber: i.accountNumber.replace(/[\s.-]/g, ''),
  accountHolder: i.accountHolder.trim().replace(/\s+/g, ' '),
  evidenceRef: i.evidenceRef.trim(),
  evidenceSha256: i.evidenceSha256.trim().toLowerCase(),
  effectiveFrom: i.effectiveFrom.trim(),
});

type Row = { status: string; bankName: string; accountNumber: string; accountHolder: string; evidenceRef: string; evidenceSha256: string | null; effectiveFrom: string; submittedAt: Date | null };
/** What the approver read: any change after (a rejection and a new submission included) makes the decision STALE. */
export const accountToken = (r: Row): string =>
  createHash('sha256')
    .update(JSON.stringify([r.status, r.bankName, r.accountNumber, r.accountHolder, r.evidenceRef, r.evidenceSha256, r.effectiveFrom, r.submittedAt?.toISOString() ?? null]))
    .digest('hex')
    .slice(0, 16);

const lock = (tx: Pick<PrismaClient, '$queryRaw'>, id: string) => tx.$queryRaw`SELECT id FROM official_accounts WHERE id = ${id}::uuid FOR UPDATE`;
const known = (entityIds: readonly string[], entity: Entity) => entityIds.includes(entity.id);

/** The unique "one open version per entity" lost a race: the same answer as finding one open. */
const raced = (e: unknown) => e instanceof Error && /Unique constraint|official_accounts_one_open/.test(e.message);

/** A new DRAFT (id empty) or an edit of an existing DRAFT. One unfinished version per entity. */
export async function saveAccount(db: PrismaClient, entityIds: readonly string[], who: Who, access: TeamAccess, entity: Entity, id: string, raw: AccountInput): Promise<AccountResult> {
  if (!invoicesEnabled()) return fail('OFF');
  if (!mayEnterAccount(who.role, access)) return fail('NOT_ALLOWED');
  if (!known(entityIds, entity)) return fail('NO_ENTITY');
  if (id !== '' && !UUID.test(id)) return fail('NO_ACCOUNT');
  const input = clean(raw);
  const bad = accountProblem(input, entity.name);
  if (bad) return fail(bad);
  const data = { ...input, evidenceSha256: input.evidenceSha256 || null, lastEditedBy: who.sub };
  try {
    return await withLegalEntities(db, entityIds, async (tx) => {
      if (id === '') {
        if (await tx.officialAccount.findFirst({ where: { legalEntityId: entity.id, status: { in: ['DRAFT', 'PENDING'] } }, select: { id: true } })) return fail('OPEN_ACCOUNT');
        const row = await tx.officialAccount.create({ data: { ...data, legalEntityId: entity.id, createdBy: who.sub } });
        return { ok: true, done: 'ACCOUNT_SAVED', id: row.id } as const;
      }
      await lock(tx, id);
      const v = await tx.officialAccount.findUnique({ where: { id }, select: { status: true, legalEntityId: true } });
      if (!v || v.legalEntityId !== entity.id) return fail('NO_ACCOUNT');
      if (v.status !== 'DRAFT') return fail('WRONG_STATE');
      await tx.officialAccount.update({ where: { id }, data });
      return { ok: true, done: 'ACCOUNT_SAVED', id } as const;
    });
  } catch (e) {
    if (raced(e)) return fail('OPEN_ACCOUNT');
    throw e;
  }
}

/** "Ajukan": the holder is checked against the PT's name once more, then the version waits for a second person. */
export async function submitAccount(db: PrismaClient, entityIds: readonly string[], who: Who, access: TeamAccess, entity: Entity, id: string, now: Date = new Date()): Promise<AccountResult> {
  if (!invoicesEnabled()) return fail('OFF');
  if (!mayEnterAccount(who.role, access)) return fail('NOT_ALLOWED');
  if (!known(entityIds, entity)) return fail('NO_ENTITY');
  if (!UUID.test(id)) return fail('NO_ACCOUNT');
  return withLegalEntities(db, entityIds, async (tx) => {
    await lock(tx, id);
    const v = await tx.officialAccount.findUnique({ where: { id } });
    if (!v || v.legalEntityId !== entity.id) return fail('NO_ACCOUNT');
    if (v.status !== 'DRAFT') return fail('WRONG_STATE');
    const bad = accountProblem({ ...v, evidenceSha256: v.evidenceSha256 ?? '' }, entity.name);
    if (bad) return fail(bad);
    await tx.officialAccount.update({ where: { id }, data: { status: 'PENDING', submittedAt: now, submittedBy: who.sub, rejectNote: null } });
    return { ok: true, done: 'ACCOUNT_SUBMITTED', id } as const;
  });
}

/**
 * Approve or reject: aiTeamManage only, never who wrote, last edited or submitted it. Approving re-checks the holder,
 * retires the account it replaces in the same transaction, and rings the alarm after the commit. A rejection is a
 * return to DRAFT with the note.
 */
export async function decideAccount(db: PrismaClient, entityIds: readonly string[], who: Who, access: TeamAccess, entity: Entity, id: string, decision: 'APPROVED' | 'REJECTED', noteRaw: string, token: string, now: Date = new Date()): Promise<AccountResult> {
  if (!invoicesEnabled()) return fail('OFF');
  if (!mayDecideClaim(access)) return fail('NOT_ALLOWED');
  if (!known(entityIds, entity)) return fail('NO_ENTITY');
  if (!UUID.test(id)) return fail('NO_ACCOUNT');
  const note = noteRaw.trim();
  if (decision === 'REJECTED' && (note.length < 1 || note.length > NOTE_MAX)) return fail('NOTE_REQUIRED');
  let bank = '';
  const r = await withLegalEntities(db, entityIds, async (tx): Promise<AccountResult> => {
    await lock(tx, id);
    const v = await tx.officialAccount.findUnique({ where: { id } });
    if (!v || v.legalEntityId !== entity.id) return fail('NO_ACCOUNT');
    if (v.status !== 'PENDING') return fail('WRONG_STATE');
    if (decision === 'REJECTED') {
      await tx.officialAccount.update({ where: { id }, data: { status: 'DRAFT', rejectNote: note } });
      return { ok: true, done: 'ACCOUNT_REJECTED', id };
    }
    if ([v.createdBy, v.submittedBy, v.lastEditedBy].includes(who.sub)) return fail('SAME_PERSON');
    if (accountToken(v) !== token) return fail('STALE');
    const bad = accountProblem({ ...v, evidenceSha256: v.evidenceSha256 ?? '' }, entity.name);
    if (bad) return fail(bad);
    await tx.officialAccount.updateMany({ where: { legalEntityId: entity.id, status: 'APPROVED' }, data: { status: 'RETIRED', retiredAt: now, retiredBy: who.sub } });
    await tx.officialAccount.update({ where: { id }, data: { status: 'APPROVED', approvedBy: who.sub, approvedAt: now } });
    bank = v.bankName;
    return { ok: true, done: 'ACCOUNT_APPROVED', id };
  });
  if (r.ok && decision === 'APPROVED') await sendAlarm(`official bank account of legal entity ${entity.id} changed to ${bank}; compare with the bank letter and with /hq/legal-entities in HYDROMART.`);
  return r;
}

/** "Pensiunkan": a draft is discarded, an approved account is retired (invoices then have no account until a new one is approved). */
export async function retireAccount(db: PrismaClient, entityIds: readonly string[], who: Who, access: TeamAccess, entity: Entity, id: string, now: Date = new Date()): Promise<AccountResult> {
  if (!invoicesEnabled()) return fail('OFF');
  if (!mayDecideClaim(access)) return fail('NOT_ALLOWED');
  if (!known(entityIds, entity)) return fail('NO_ENTITY');
  if (!UUID.test(id)) return fail('NO_ACCOUNT');
  let wasApproved = false;
  const r = await withLegalEntities(db, entityIds, async (tx): Promise<AccountResult> => {
    await lock(tx, id);
    const v = await tx.officialAccount.findUnique({ where: { id }, select: { status: true, legalEntityId: true } });
    if (!v || v.legalEntityId !== entity.id) return fail('NO_ACCOUNT');
    if (v.status !== 'DRAFT' && v.status !== 'APPROVED') return fail('WRONG_STATE');
    wasApproved = v.status === 'APPROVED';
    await tx.officialAccount.update({ where: { id }, data: { status: 'RETIRED', retiredAt: now, retiredBy: who.sub } });
    return { ok: true, done: 'ACCOUNT_RETIRED', id };
  });
  if (r.ok && wasApproved) await sendAlarm(`official bank account of legal entity ${entity.id} retired; no invoice can be issued until a new one is approved.`);
  return r;
}

/** The one account an invoice may name: the APPROVED one of the entity, or null. Nothing else is ever shown as official (AI-25b reads this). */
export async function officialAccount(db: PrismaClient, entityIds: readonly string[], entityId: string): Promise<OfficialAccount | null> {
  const r = await withLegalEntities(db, entityIds, (tx) => tx.officialAccount.findFirst({ where: { legalEntityId: entityId, status: 'APPROVED' } }));
  return r ? { id: r.id, bankName: r.bankName, accountNumber: r.accountNumber, accountHolder: r.accountHolder } : null;
}
