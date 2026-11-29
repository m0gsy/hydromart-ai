'use server';

// AI-17a: the writes of /calon-mitra/kode: Marketing (prospectCrm = `full` access) issues, pauses, retires and deletes
// referral codes of one legal entity. Access is asked of hydromart again on every write.
import { redirect } from 'next/navigation';

import { attributionOn } from '@/lib/attribution/rules';
import { HOLDER_KIND } from '@/lib/attribution/labels';
import { issueCode, removeCode, setCodeStatus, type Result } from '@/lib/attribution/service';
import type { CodeHolderKind } from '@/generated/prisma/client';
import { requireSession } from '@/lib/auth/session';
import { crmAccess } from '@/lib/crm/access';
import { prisma } from '@/lib/db';

import { text } from '../../klaim/act';

const PATH = '/calon-mitra/kode';

async function open(form: FormData) {
  const session = await requireSession(PATH);
  if (!attributionOn()) redirect('/');
  const access = await crmAccess(session.token);
  if (access.kind !== 'full') redirect(`${PATH}?e=NOT_ALLOWED`);
  const entity = access.legalEntities.find((e) => e.id === text(form, 'be').toLowerCase()) ?? access.legalEntities[0];
  if (!entity) redirect(`${PATH}?e=NOT_ALLOWED`);
  return { entity: entity.id, actor: session.sub };
}
const back = (r: Result, done: string): never => redirect(r.ok ? `${PATH}?ok=${done}` : `${PATH}?e=${r.error}`);

export async function issueCodeAction(form: FormData) {
  const { entity, actor } = await open(form);
  const kind = text(form, 'jenis');
  const partner = text(form, 'mitra');
  back(
    Object.hasOwn(HOLDER_KIND, kind)
      ? await issueCode(prisma, entity, actor, { holderKind: kind as CodeHolderKind, ...(partner ? { holderProspectId: partner } : {}), holderLabel: text(form, 'label'), note: text(form, 'catatan') })
      : { ok: false, error: 'INVALID' },
    'ISSUED',
  );
}

export async function codeStatusAction(form: FormData) {
  const { entity } = await open(form);
  const to = text(form, 'ke');
  back(to === 'ACTIVE' || to === 'PAUSED' || to === 'RETIRED' ? await setCodeStatus(prisma, entity, text(form, 'id'), to) : { ok: false, error: 'INVALID' }, 'CODE_SET');
}

export async function removeCodeAction(form: FormData) {
  const { entity } = await open(form);
  back(await removeCode(prisma, entity, text(form, 'id')), 'REMOVED');
}
