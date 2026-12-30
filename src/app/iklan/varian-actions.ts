'use server';

// AI-30c: the writes of the ad variants and the ad gate; each hands the decision to src/lib/ads/service.ts. Nothing here publishes:
// "Tandai tayang" and "Tandai selesai" only record a human act in Meta. Off (nothing happens) until ADS_ENABLED.
import { redirect } from 'next/navigation';

import { keyReady } from '@/lib/agents/registry';
import { generateVariants } from '@/lib/ads/agent';
import { adsOn } from '@/lib/ads/rules';
import { createNextVariantVersion, createVariant, decideVariant, markEnded, markLive, requestVariantRevision, saveGate, submitVariant, updateVariant, type AdInput, type GateInput } from '@/lib/ads/service';
import { prisma } from '@/lib/db';
import { leadFormEntityId } from '@/lib/leads/config';
import { isSwitchedOff } from '@/lib/llm-guard';

import { act, ID, text } from '../klaim/act';

const on = () => {
  if (!adsOn()) redirect('/');
};
const input = (form: FormData): AdInput => ({
  campaignId: text(form, 'kampanye'),
  format: text(form, 'format'),
  headline: text(form, 'judul'),
  primaryText: text(form, 'teks'),
  description: text(form, 'deskripsi'),
  cta: text(form, 'ajakan'),
  destination: text(form, 'tujuan'),
  metaFormId: text(form, 'formMeta'),
  visualBrief: text(form, 'brief'),
  planStart: text(form, 'mulai'),
  planEnd: text(form, 'selesai'),
  claimIds: form.getAll('klaim').filter((v): v is string => typeof v === 'string'),
});
const base = (campaign: string) => (ID.test(campaign) ? `/iklan/${campaign}/varian` : '/iklan');
const pathOf = (form: FormData) => {
  const campaign = text(form, 'kampanye');
  const id = text(form, 'id');
  return ID.test(campaign) && ID.test(id) ? `/iklan/${campaign}/varian/${id}` : '/iklan';
};

export async function createVariantAction(form: FormData) {
  on();
  const campaign = text(form, 'kampanye');
  await act(`${base(campaign)}/baru`, base(campaign), true, (who, a) => createVariant(prisma, who, a, input(form)));
}
export async function updateVariantAction(form: FormData) {
  on();
  await act(pathOf(form), '/iklan', false, (who, a) => updateVariant(prisma, who, a, text(form, 'id'), input(form)));
}
export async function submitVariantAction(form: FormData) {
  on();
  await act(pathOf(form), '/iklan', false, (who, a) => submitVariant(prisma, who, a, text(form, 'id')));
}
export async function approveVariantAction(form: FormData) {
  on();
  await act(pathOf(form), '/iklan', false, (who, a) => decideVariant(prisma, who, a, text(form, 'id'), 'APPROVED', '', text(form, 'v')));
}
export async function rejectVariantAction(form: FormData) {
  on();
  await act(pathOf(form), '/iklan', false, (who, a) => decideVariant(prisma, who, a, text(form, 'id'), 'REJECTED', text(form, 'catatan'), ''));
}
/** AK-7a: "Minta revisi" (the note is required, the rule that failed is optional). */
export async function reviseVariantAction(form: FormData) {
  on();
  await act(pathOf(form), '/iklan', false, (who, a) => requestVariantRevision(prisma, who, a, text(form, 'id'), text(form, 'catatan'), text(form, 'aturan')));
}
/** AK-7a: "Buat versi berikutnya" of a REVISI variant; lands on the new draft. */
export async function nextVariantVersionAction(form: FormData) {
  on();
  await act(pathOf(form), base(text(form, 'kampanye')), true, (who, a) => createNextVariantVersion(prisma, who, a, text(form, 'id')));
}
export async function liveVariantAction(form: FormData) {
  on();
  await act(pathOf(form), '/iklan', false, (who, a) => markLive(prisma, who, a, text(form, 'id'), text(form, 'hari'), text(form, 'idMeta')));
}
export async function endVariantAction(form: FormData) {
  on();
  await act(pathOf(form), '/iklan', false, (who, a) => markEnded(prisma, who, a, text(form, 'id'), text(form, 'hari')));
}

export async function saveGateAction(form: FormData) {
  on();
  const kind = text(form, 'aksi');
  const gate: GateInput | null =
    kind === 'LEGAL_SET'
      ? { kind, reviewId: text(form, 'tinjauan') }
      : kind === 'META_SET'
        ? { kind, accountRef: text(form, 'akun'), verifiedOn: text(form, 'hari') }
        : kind === 'RISK_ACCEPTED'
          ? { kind, agreed: text(form, 'setuju') === 'ya' }
          : kind === 'LEGAL_CLEARED' || kind === 'META_CLEARED' || kind === 'RISK_REVOKED'
            ? { kind }
            : null;
  await act('/iklan/gerbang', '/iklan', false, (who, a) => (gate ? saveGate(prisma, who, a, gate) : Promise.resolve({ ok: false, error: 'NOT_ALLOWED' } as const)));
}

/** "Buat variasi": the Iklan agent drafts 1 to 5 variants of the campaign (templates without a key). Drafts only: what a person asks for, a person submits. */
export async function generateVariantsAction(form: FormData) {
  on();
  const campaign = text(form, 'kampanye');
  const path = ID.test(campaign) ? `/iklan/${campaign}/varian/agen` : '/iklan';
  await act(path, '/iklan', false, async (_who, a) =>
    generateVariants(
      prisma,
      a,
      { campaignId: campaign, claimIds: form.getAll('klaim').filter((v): v is string => typeof v === 'string'), destination: text(form, 'tujuan'), cta: text(form, 'ajakan'), metaFormId: text(form, 'formMeta'), planStart: text(form, 'mulai'), planEnd: text(form, 'selesai'), count: Number(text(form, 'jumlah')) },
      { now: new Date(), stopped: await isSwitchedOff(prisma, 'agent:iklan'), llm: (await keyReady('iklan')) ? { entityId: leadFormEntityId() } : null },
    ),
  );
}
