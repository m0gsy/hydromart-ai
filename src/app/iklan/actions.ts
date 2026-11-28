'use server';

// AI-17a: the writes of the ad campaign registry and the monthly spend. Each asks hydromart for the person's access
// again (a form posted after a role change must not work); the result travels back as a code in the query string.
import { redirect } from 'next/navigation';

import { teamAccess } from '@/lib/agents/access';
import { attributionOn } from '@/lib/attribution/rules';
import { CAMPAIGN_STATUS, OBJECTIVE } from '@/lib/attribution/labels';
import { createCampaign, saveSpend, setCampaignStatus, type Result } from '@/lib/attribution/service';
import type { CampaignObjective, CampaignStatus } from '@/generated/prisma/client';
import { requireSession } from '@/lib/auth/session';
import { crmAccess } from '@/lib/crm/access';
import { mayWriteClaim } from '@/lib/claims/rules';
import { prisma } from '@/lib/db';

import { ID, text } from '../klaim/act';

const back = (path: string, r: Result, done: string): never => redirect(r.ok ? `${path}?ok=${done}` : `${path}?e=${r.error}`);
const rupiah = (v: string) => (/^[0-9]{1,10}$/.test(v) ? Number(v) : Number.NaN);

/** Marketing or whoever manages the team writes the registry. */
async function writer(path: string) {
  const session = await requireSession(path);
  if (!attributionOn()) redirect('/');
  const access = await teamAccess(session.token);
  if (access.kind !== 'ok' || !mayWriteClaim(access)) redirect(`${path}?e=NOT_ALLOWED`);
  const crm = await crmAccess(session.token);
  return { session, entityIds: crm.kind === 'full' ? crm.legalEntities.map((e) => e.id) : [] };
}

export async function createCampaignAction(form: FormData) {
  const { session, entityIds } = await writer('/iklan/baru');
  const budget = text(form, 'anggaran');
  const objective = text(form, 'tujuan');
  const r = Object.hasOwn(OBJECTIVE, objective)
    ? await createCampaign(prisma, entityIds, session.sub, {
        code: text(form, 'kode'),
        name: text(form, 'nama'),
        objective: objective as CampaignObjective,
        plannedStart: text(form, 'mulai'),
        plannedEnd: text(form, 'selesai'),
        budgetIdrPlanned: budget ? rupiah(budget) : null,
        note: text(form, 'catatan'),
      })
    : ({ ok: false, error: 'INVALID' } as const);
  back('/iklan/baru', r, 'CAMPAIGN');
}

export async function setCampaignStatusAction(form: FormData) {
  const id = text(form, 'id');
  const path = ID.test(id) ? `/iklan/${id}` : '/iklan';
  await writer(path);
  const status = text(form, 'status');
  back(path, Object.hasOwn(CAMPAIGN_STATUS, status) ? await setCampaignStatus(prisma, id, status as CampaignStatus) : { ok: false, error: 'INVALID' }, 'STATUS');
}

/** The month's cost, typed by someone who holds the CRM (Marketing): the amount belongs to a legal entity. */
export async function saveSpendAction(form: FormData) {
  const id = text(form, 'id');
  const path = ID.test(id) ? `/iklan/${id}` : '/iklan';
  const session = await requireSession(path);
  if (!attributionOn()) redirect('/');
  const crm = await crmAccess(session.token);
  if (crm.kind !== 'full') redirect(`${path}?e=NOT_ALLOWED`);
  const entity = crm.legalEntities.find((e) => e.id === text(form, 'be').toLowerCase()) ?? crm.legalEntities[0];
  if (!entity) redirect(`${path}?e=NOT_ALLOWED`);
  back(path, await saveSpend(prisma, entity.id, session.sub, { campaignId: id, month: text(form, 'bulan'), amountIdr: rupiah(text(form, 'jumlah')), note: text(form, 'catatan') }), 'SPEND');
}
