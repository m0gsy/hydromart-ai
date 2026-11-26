// AI-13d: the draft depot a WON calon mitra turns into at hydromart (contract sections 2 and 3).
// hydromart re-checks everything the CRM checks here, so these checks only keep a refusal from
// being the first the person hears of it; the draft itself is made by HQ there (nothing is sent
// to the owner by this call, and no depot is created).
import type { ChecklistItem, ChecklistStatus, ProspectStage } from '@/generated/prisma/client';
import { TIMEOUT_MS } from '@/lib/read/client';

import { apiUrlFor } from './access';

export type DraftSource = {
  stage: ProspectStage;
  fullName: string;
  city: string;
  province: string | null;
  agreementSignedOn: string | null;
  legacyApplicationId: string | null;
  phones: { e164: string; isPrimary: boolean; consent: boolean; withdrawnAt: Date | null }[];
  handovers: { status: string; handedOn: string; versionLabel: string; sha256: string; receiptRef: string }[];
  checklist: { item: ChecklistItem; status: ChecklistStatus }[];
};

export type Blocker = 'NOT_WON' | 'NO_AGREEMENT_DATE' | 'NO_PROSPECTUS' | 'CHECKLIST_INCOMPLETE' | 'NO_PROVINCE' | 'NO_CONSENTED_PHONE';

const ITEMS: ChecklistItem[] = ['KTP_NPWP', 'LOCATION_PROOF', 'CAPITAL_DEPOSIT', 'FIELD_SURVEY'];

/** The number the owner is reached on: the primary one with consent, else any with consent. */
export function ownerPhone(p: Pick<DraftSource, 'phones'>): string | null {
  const ok = p.phones.filter((ph) => ph.consent && !ph.withdrawnAt);
  return (ok.find((ph) => ph.isPrimary) ?? ok[0])?.e164 ?? null;
}

/** Why a draft cannot be made yet, in the order the screen lists them. Empty: it can. */
export function draftBlockers(p: DraftSource): Blocker[] {
  const out: Blocker[] = [];
  if (p.stage !== 'WON') out.push('NOT_WON');
  if (!p.agreementSignedOn) out.push('NO_AGREEMENT_DATE');
  if (!p.handovers.some((h) => h.status === 'ACTIVE')) out.push('NO_PROSPECTUS');
  if (!ITEMS.every((i) => p.checklist.find((c) => c.item === i)?.status === 'VERIFIED')) out.push('CHECKLIST_INCOMPLETE');
  if (!p.province?.trim()) out.push('NO_PROVINCE');
  if (!ownerPhone(p)) out.push('NO_CONSENTED_PHONE');
  return out;
}

export type DraftBody = {
  prospectId: string;
  legacyApplicationId: string | null;
  proposedName: string;
  city: string;
  province: string;
  owner: { fullName: string; phoneE164: string };
  prospectusHandedOn: string;
  prospectusSha256: string;
  prospectusVersionLabel: string;
  prospectusReceipt: string;
  agreementSignedOn: string;
  checklist: { ktpNpwp: ChecklistStatus; locationProof: ChecklistStatus; capitalDeposit: ChecklistStatus; fieldSurvey: ChecklistStatus };
};

/** The name proposed for the depot unless the person writes another. */
export const defaultDepotName = (city: string) => `Depot ${city}`.slice(0, 80);
export const validDepotName = (name: string) => name.trim().length >= 3 && name.trim().length <= 80;

/** The request body of contract section 2, or null while something is missing (draftBlockers says what). */
export function buildDraftBody(prospectId: string, p: DraftSource, proposedName: string): DraftBody | null {
  const handover = p.handovers.find((h) => h.status === 'ACTIVE');
  const phone = ownerPhone(p);
  const status = (item: ChecklistItem): ChecklistStatus => p.checklist.find((c) => c.item === item)?.status ?? 'NOT_STARTED';
  if (!handover || !phone || !p.agreementSignedOn || !p.province?.trim()) return null;
  return {
    prospectId,
    legacyApplicationId: p.legacyApplicationId,
    proposedName: proposedName.trim(),
    city: p.city,
    province: p.province.trim(),
    owner: { fullName: p.fullName, phoneE164: phone },
    prospectusHandedOn: handover.handedOn,
    prospectusSha256: handover.sha256,
    prospectusVersionLabel: handover.versionLabel,
    prospectusReceipt: handover.receiptRef,
    agreementSignedOn: p.agreementSignedOn,
    checklist: { ktpNpwp: status('KTP_NPWP'), locationProof: status('LOCATION_PROOF'), capitalDeposit: status('CAPITAL_DEPOSIT'), fieldSurvey: status('FIELD_SURVEY') },
  };
}

export type DraftSendResult =
  | { kind: 'sent'; draftId: string }
  | { kind: 'already-onboarded'; depotId: string | null; depotCode: string | null }
  | { kind: 'conflict' }
  | { kind: 'checklist-incomplete' }
  | { kind: 'cooling-off'; earliestOn: string | null }
  | { kind: 'invalid' }
  | { kind: 'forbidden' }
  /** 503 DRAFT_BUSY, a timeout, a network error or any answer this code does not know: try again. */
  | { kind: 'busy' };

type Opts = { apiUrl?: string; fetchImpl?: typeof fetch; timeoutMs?: number };
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;

/** The error code of a refusal, wherever the body keeps it (the contract names the codes, not the field). */
function codeOf(body: unknown): string {
  if (!isObject(body)) return '';
  const nested = isObject(body.error) ? body.error : null;
  for (const v of [body.code, body.error, body.message, nested?.code, nested?.message]) if (typeof v === 'string') return v;
  return '';
}

/** POST the draft. One attempt, a timeout, no retry (a replay is safe at hydromart, but the person decides). */
export async function sendDraft(token: string, body: DraftBody, opts: Opts = {}): Promise<DraftSendResult> {
  const apiUrl = opts.apiUrl ?? process.env.HYDROMART_API_URL;
  if (!apiUrl) return { kind: 'busy' };
  try {
    const res = await (opts.fetchImpl ?? fetch)(apiUrlFor(apiUrl, '/depot/api/v1/ai/drafts/depots/from-crm'), {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, accept: 'application/json', 'content-type': 'application/json', 'x-ai-suggestion-id': body.prospectId },
      body: JSON.stringify(body),
      cache: 'no-store',
      signal: AbortSignal.timeout(opts.timeoutMs ?? TIMEOUT_MS),
    });
    const answer: unknown = await res.json().catch(() => null);
    if (res.status === 200 || res.status === 201) {
      const id = isObject(answer) ? answer.draftId : null;
      return typeof id === 'string' && UUID.test(id) ? { kind: 'sent', draftId: id.toLowerCase() } : { kind: 'busy' };
    }
    const code = codeOf(answer);
    if (res.status === 409) {
      if (code.includes('ALREADY_ONBOARDED')) {
        const a = isObject(answer) ? answer : {};
        return {
          kind: 'already-onboarded',
          depotId: typeof a.depotId === 'string' && UUID.test(a.depotId) ? a.depotId.toLowerCase() : null,
          depotCode: typeof a.depotCode === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/.test(a.depotCode) ? a.depotCode : null,
        };
      }
      return code.includes('DRAFT_CONFLICT') ? { kind: 'conflict' } : { kind: 'busy' };
    }
    if (res.status === 422) {
      if (code.includes('CHECKLIST_INCOMPLETE')) return { kind: 'checklist-incomplete' };
      if (code.includes('COOLING_OFF_NOT_MET')) {
        const on = isObject(answer) ? answer.earliestOn : null;
        return { kind: 'cooling-off', earliestOn: typeof on === 'string' && DAY.test(on) ? on : null };
      }
      return { kind: 'invalid' };
    }
    if (res.status === 400) return { kind: 'invalid' };
    if (res.status === 401 || res.status === 403) return { kind: 'forbidden' };
    return { kind: 'busy' };
  } catch {
    return { kind: 'busy' };
  }
}

export type DraftStatus = {
  draftId: string;
  status: 'DRAFT' | 'ACTIVATED' | 'REJECTED';
  decisionNote: string | null;
  depotId: string | null;
  depotCode: string | null;
};
export type DraftRead = { kind: 'none' } | { kind: 'ok'; draft: DraftStatus } | { kind: 'unavailable' };

/** What HQ has done with the draft. Fails soft: anything unclear is `unavailable`, and the page says so. */
export async function readDraft(token: string, prospectId: string, opts: Opts = {}): Promise<DraftRead> {
  const apiUrl = opts.apiUrl ?? process.env.HYDROMART_API_URL;
  if (!apiUrl || !UUID.test(prospectId)) return { kind: 'unavailable' };
  try {
    const res = await (opts.fetchImpl ?? fetch)(apiUrlFor(apiUrl, `/depot/api/v1/ai/drafts/depots/from-crm/${prospectId.toLowerCase()}`), {
      headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(opts.timeoutMs ?? TIMEOUT_MS),
    });
    if (res.status === 404) return { kind: 'none' };
    if (!res.ok) return { kind: 'unavailable' };
    const a: unknown = await res.json().catch(() => null);
    if (!isObject(a) || typeof a.draftId !== 'string' || !UUID.test(a.draftId)) return { kind: 'unavailable' };
    if (a.status !== 'DRAFT' && a.status !== 'ACTIVATED' && a.status !== 'REJECTED') return { kind: 'unavailable' };
    return {
      kind: 'ok',
      draft: {
        draftId: a.draftId.toLowerCase(),
        status: a.status,
        // HQ's note is text from another system: shown as text, cut to a sane length.
        decisionNote: typeof a.decisionNote === 'string' ? a.decisionNote.slice(0, 500) : null,
        depotId: typeof a.depotId === 'string' && UUID.test(a.depotId) ? a.depotId.toLowerCase() : null,
        depotCode: typeof a.depotCode === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/.test(a.depotCode) ? a.depotCode : null,
      },
    };
  } catch {
    return { kind: 'unavailable' };
  }
}
