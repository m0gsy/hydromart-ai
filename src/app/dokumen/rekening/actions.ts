'use server';

// AI-25a: the writes of the official account screens; each hands the decision to src/lib/docs/accounts.ts.
// The person's team access is asked of hydromart-digital again, and the legal entity must be one of theirs.
import { redirect } from 'next/navigation';

import { teamAccess } from '@/lib/agents/access';
import type { Who } from '@/lib/agents/control';
import type { TeamAccess } from '@/lib/agents/rules';
import { requireSession } from '@/lib/auth/session';
import { crmAccess } from '@/lib/crm/access';
import { prisma } from '@/lib/db';
import { decideAccount, retireAccount, saveAccount, submitAccount, type AccountInput, type AccountResult, type Entity } from '@/lib/docs/accounts';

import { ID, text } from '../../klaim/act';

const idOf = (form: FormData) => {
  const id = text(form, 'accountId');
  return ID.test(id) ? id : '';
};

async function act(form: FormData, toItem: boolean, run: (ids: string[], who: Who, access: TeamAccess, entity: Entity) => Promise<AccountResult>): Promise<never> {
  const id = idOf(form);
  const path = id ? `/dokumen/rekening/${id}` : '/dokumen/rekening';
  const session = await requireSession(path);
  const [access, crm] = await Promise.all([teamAccess(session.token), crmAccess(session.token)]);
  if (access.kind !== 'ok') redirect(`${path}?e=NOT_ALLOWED`);
  if (crm.kind !== 'full' && crm.kind !== 'aggregate') redirect(`${path}?e=NO_ENTITY`);
  const entity = crm.legalEntities.find((e) => e.id === text(form, 'entity').toLowerCase());
  if (!entity) redirect(`${path}?e=NO_ENTITY`);
  const r = await run(crm.legalEntities.map((e) => e.id), { sub: session.sub, role: access.role }, access, entity);
  if (!r.ok) redirect(`${path}?e=${r.error}`);
  redirect(`${toItem ? `/dokumen/rekening/${r.id}` : path}?ok=${r.done}`);
}

const inputOf = (form: FormData): AccountInput => ({
  bankName: text(form, 'bank'),
  accountNumber: text(form, 'nomor'),
  accountHolder: text(form, 'pemilik'),
  evidenceRef: text(form, 'bukti'),
  evidenceSha256: text(form, 'sha'),
  effectiveFrom: text(form, 'berlaku'),
});

/** Simpan and Ajukan post the whole form: it is saved first (a new draft when there is no id), then submitted for "ajukan". */
export async function editAccountAction(form: FormData) {
  const submit = text(form, 'op') === 'ajukan';
  await act(form, true, async (ids, who, access, entity) => {
    const saved = await saveAccount(prisma, ids, who, access, entity, idOf(form), inputOf(form));
    return saved.ok && submit ? submitAccount(prisma, ids, who, access, entity, saved.id) : saved;
  });
}
export async function approveAccountAction(form: FormData) {
  await act(form, false, (ids, who, access, entity) => decideAccount(prisma, ids, who, access, entity, idOf(form), 'APPROVED', '', text(form, 'v')));
}
export async function rejectAccountAction(form: FormData) {
  await act(form, false, (ids, who, access, entity) => decideAccount(prisma, ids, who, access, entity, idOf(form), 'REJECTED', text(form, 'catatan'), ''));
}
export async function retireAccountAction(form: FormData) {
  await act(form, false, (ids, who, access, entity) => retireAccount(prisma, ids, who, access, entity, idOf(form)));
}
