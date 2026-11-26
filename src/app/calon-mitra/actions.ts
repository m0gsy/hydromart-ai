'use server';

// AI-13b: the writes of the calon mitra screens. Every action checks the session, asks hydromart
// for the person's CRM access again (a form posted after the grant was taken back must not
// work), and refuses anything but `full` (settings need `settings` too). The person is the
// session's, never a field of the form. What went wrong travels back as a code of
// src/lib/crm/labels.ts in the query string, never as text.
import { redirect } from 'next/navigation';

import { requireSession } from '@/lib/auth/session';
import { crmAccess } from '@/lib/crm/access';
import { prisma } from '@/lib/db';
import { hashPdf } from '@/lib/crm/pdf';
import {
  addFollowUp,
  addNote,
  assignPic,
  changeStage,
  completeFollowUp,
  createProspect,
  decideProspectusCorrection,
  recordProspectus,
  requestProspectusCorrection,
  requestPurge,
  setChecklistItem,
  setPhoneConsent,
  withdrawConsent,
  type CrmError,
  type Ctx,
  type Fail,
  type Ok,
} from '@/lib/crm/service';
import { setSourceCost, setThresholds } from '@/lib/crm/settings';
import { STAGES, SOURCE, CAPITAL, OWNERSHIP, START_PLAN, CHECKLIST_ITEM, CHECKLIST_STATUS } from '@/lib/crm/labels';
import type { CapitalRange, ChecklistItem, ChecklistStatus, LocationOwnership, ProspectSource, ProspectStage, StartPlan } from '@/generated/prisma/client';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The consent a salesperson records from the person's yes: where it was given and which wording. */
const CONSENT = { source: 'CRM_SALES', version: 'crm-2026-11' } as const;

const text = (form: FormData, key: string) => {
  const v = form.get(key);
  return typeof v === 'string' ? v.trim() : '';
};
const choice = <T extends string>(table: Record<string, string>, value: string): T | undefined => (Object.hasOwn(table, value) ? (value as T) : undefined);
const here = (id: string) => (UUID.test(id) ? `/calon-mitra/${id}` : '/calon-mitra');

type Opened = { ctx: Ctx; settings: boolean; entities: { id: string; name: string }[] };

/** The caller with full CRM access, or null. */
async function open(path: string): Promise<Opened | null> {
  const session = await requireSession(path);
  const access = await crmAccess(session.token);
  if (access.kind !== 'full') return null;
  return {
    ctx: { db: prisma, legalEntityIds: access.legalEntities.map((e) => e.id), actor: session.sub },
    settings: access.settings,
    entities: access.legalEntities,
  };
}

type Outcome = Ok | Fail | { ok: false; duplicateOf: string };

/** Runs a service call; a throw is logged (no data in the line) and becomes FAILED. */
async function attempt(work: () => Promise<Outcome>): Promise<Outcome> {
  try {
    return await work();
  } catch (error) {
    console.error('calon mitra: an action failed', (error as Error)?.name);
    return { ok: false, error: 'FAILED' as CrmError };
  }
}

function back(path: string, outcome: Outcome | null, done: string): never {
  const q = new URLSearchParams();
  if (outcome === null) q.set('e', 'FORBIDDEN');
  else if (outcome.ok) q.set('ok', done);
  else if ('duplicateOf' in outcome) q.set('dup', outcome.duplicateOf);
  else {
    q.set('e', outcome.error);
    if (outcome.earliestOn) q.set('d', outcome.earliestOn);
  }
  redirect(`${path}?${q}`);
}

/** The shape every per-prospect action shares: open, call, redirect back to the prospect. */
async function onProspect(form: FormData, done: string, call: (o: Opened, id: string) => Promise<Outcome>): Promise<void> {
  const id = text(form, 'id');
  const path = here(id);
  const o = await open(path);
  back(path, o ? await attempt(() => call(o, id)) : null, done);
}

// ---- a new calon mitra ------------------------------------------------------------------

export async function createProspectAction(form: FormData): Promise<void> {
  const o = await open('/calon-mitra/baru');
  if (!o) return back('/calon-mitra/baru', null, 'created');
  const phones = [0, 1, 2]
    .map((i) => ({ number: text(form, `phone_${i}`), consent: form.get(`consent_${i}`) === 'on' ? CONSENT : undefined }))
    .filter((p) => p.number !== '');
  const entity = text(form, 'legalEntityId') || o.entities[0]?.id || '';
  const outcome = await attempt(() =>
    createProspect(o.ctx, {
      legalEntityId: entity,
      fullName: text(form, 'fullName'),
      city: text(form, 'city'),
      province: text(form, 'province') || undefined,
      occupation: text(form, 'occupation') || undefined,
      capitalRange: choice<CapitalRange>(CAPITAL, text(form, 'capitalRange')),
      locationOwnership: choice<LocationOwnership>(OWNERSHIP, text(form, 'locationOwnership')),
      packageInterest: text(form, 'packageInterest') || undefined,
      startPlan: choice<StartPlan>(START_PLAN, text(form, 'startPlan')),
      source: choice<ProspectSource>(SOURCE, text(form, 'source')) ?? 'OTHER',
      picAccountId: text(form, 'pic') || undefined,
      phones,
    }),
  );
  if (outcome.ok && 'prospectId' in outcome) return back(here(outcome.prospectId as string), outcome, 'created');
  return back('/calon-mitra/baru', outcome, 'created');
}

// ---- on one calon mitra -----------------------------------------------------------------

export const changeStageAction = (form: FormData) =>
  onProspect(form, 'stage', (o, id) => {
    const to = choice<ProspectStage>(Object.fromEntries(STAGES.map((s) => [s, s])), text(form, 'to'));
    if (!to) return Promise.resolve<Fail>({ ok: false, error: 'INVALID' });
    return changeStage(o.ctx, id, {
      to,
      note: text(form, 'note') || undefined,
      lostReason: text(form, 'lostReason') || undefined,
      agreementSignedOn: text(form, 'agreementSignedOn') || undefined,
    });
  });

export const assignPicAction = (form: FormData) =>
  onProspect(form, 'pic', (o, id) => assignPic(o.ctx, id, text(form, 'pic') || o.ctx.actor, text(form, 'note') || undefined));

export const addFollowUpAction = (form: FormData) =>
  onProspect(form, 'followup', (o, id) => {
    // A date and time in WIB, from <input type="datetime-local">.
    const raw = text(form, 'dueAt');
    const dueAt = new Date(/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}$/.test(raw) ? `${raw}:00+07:00` : NaN);
    return addFollowUp(o.ctx, id, { dueAt, assignedTo: text(form, 'assignedTo') || undefined, note: text(form, 'note') || undefined });
  });

export const completeFollowUpAction = (form: FormData) => onProspect(form, 'followupdone', (o) => completeFollowUp(o.ctx, text(form, 'followUpId')));

export const addNoteAction = (form: FormData) => onProspect(form, 'note', (o, id) => addNote(o.ctx, id, text(form, 'body')));

export const setChecklistAction = (form: FormData) =>
  onProspect(form, 'checklist', (o, id) => {
    const item = choice<ChecklistItem>(CHECKLIST_ITEM, text(form, 'item'));
    const status = choice<ChecklistStatus>(CHECKLIST_STATUS, text(form, 'status'));
    if (!item || !status) return Promise.resolve<Fail>({ ok: false, error: 'INVALID' });
    return setChecklistItem(o.ctx, id, item, status, text(form, 'note') || undefined);
  });

export const setConsentAction = (form: FormData) =>
  onProspect(form, 'consent', (o) =>
    text(form, 'give') === '1' ? setPhoneConsent(o.ctx, text(form, 'phoneId'), CONSENT) : withdrawConsent(o.ctx, text(form, 'phoneId')),
  );

export async function purgeAction(form: FormData): Promise<void> {
  const id = text(form, 'id');
  const o = await open(here(id));
  // The checkbox is the person's own yes; a post without it is not a deletion.
  const r = o ? (form.get('confirm') === 'on' ? await attempt(() => requestPurge(o.ctx, id)) : { ok: false as const, error: 'INVALID' as CrmError }) : null;
  // The prospect is gone: back to the list, not to its page.
  if (r?.ok) redirect('/calon-mitra?ok=purged');
  back(here(id), r, 'purged');
}

// ---- prospectus ---------------------------------------------------------------------------

/** The PDF is hashed here and dropped: only the SHA-256 and what the person wrote are kept. */
async function handoverFrom(form: FormData) {
  const file = form.get('pdf');
  const sha256 = file instanceof Blob ? await hashPdf(file) : null;
  if (!sha256) return null;
  return { handedOn: text(form, 'handedOn'), versionLabel: text(form, 'versionLabel'), sha256, receiptRef: text(form, 'receiptRef') };
}

export const recordProspectusAction = (form: FormData) =>
  onProspect(form, 'prospectus', async (o, id) => {
    const h = await handoverFrom(form);
    return h ? recordProspectus(o.ctx, id, h) : { ok: false, error: 'PDF_INVALID' as CrmError };
  });

export const requestCorrectionAction = (form: FormData) =>
  onProspect(form, 'correction', async (o, id) => {
    const h = await handoverFrom(form);
    return h ? requestProspectusCorrection(o.ctx, id, h) : { ok: false, error: 'PDF_INVALID' as CrmError };
  });

export const decideCorrectionAction = (form: FormData) =>
  onProspect(form, 'decided', (o) => decideProspectusCorrection(o.ctx, text(form, 'handoverId'), text(form, 'decision') === 'approve'));

// ---- setelan ------------------------------------------------------------------------------

export async function setThresholdsAction(form: FormData): Promise<void> {
  const o = await open('/calon-mitra/setelan');
  const path = '/calon-mitra/setelan';
  if (!o || !o.settings) return back(path, null, 'settings');
  back(
    path,
    await attempt(() => setThresholds(o.ctx, { legalEntityId: text(form, 'legalEntityId'), hotMin: Number(text(form, 'hotMin')), warmMin: Number(text(form, 'warmMin')) })),
    'settings',
  );
}

export async function setCostAction(form: FormData): Promise<void> {
  const o = await open('/calon-mitra/setelan');
  const path = '/calon-mitra/setelan';
  if (!o) return back(path, null, 'cost');
  const source = choice<ProspectSource>(SOURCE, text(form, 'source'));
  const amount = text(form, 'amountIdr');
  back(
    path,
    source && /^[0-9]{1,10}$/.test(amount)
      ? await attempt(() => setSourceCost(o.ctx, { legalEntityId: text(form, 'legalEntityId'), weekStart: text(form, 'weekStart'), source, amountIdr: Number(amount) }))
      : { ok: false, error: 'INVALID' },
    'cost',
  );
}
