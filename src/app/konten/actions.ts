'use server';

// AI-30: the writes of the content calendar; each hands the decision to src/lib/content/service.ts.
// Nothing here publishes: "Tandai sudah tayang" only records a post made by hand on the channel.
import { decideContent, createContent, createNextContentVersion, markTayang, requestContentRevision, submitContent, takeBackContent, updateContent, type ContentInput } from '@/lib/content/service';
import { prisma } from '@/lib/db';
import { leadFormEntityId } from '@/lib/leads/config';
import { createVideoDraft } from '@/lib/video/service';

import { act, ID, text } from '../klaim/act';

const input = (form: FormData): ContentInput => ({
  scheduledOn: text(form, 'tanggal'),
  channel: text(form, 'kanal'),
  format: text(form, 'format'),
  topic: text(form, 'topik'),
  title: text(form, 'judul'),
  body: text(form, 'isi'),
  visualBrief: text(form, 'brief'),
  claimIds: form.getAll('klaim').filter((v): v is string => typeof v === 'string'),
  video: { durationSec: Number(text(form, 'durasi')), aspect: text(form, 'rasio'), shotList: text(form, 'adegan'), onScreenText: text(form, 'teks_layar') },
});
const pathOf = (id: string) => (ID.test(id) ? `/konten/${id}` : '/konten');

export async function createContentAction(form: FormData) {
  await act('/konten/baru', '/konten', true, (who, a) => createContent(prisma, who, a, input(form)));
}
export async function draftVideoAction(form: FormData) {
  await act('/konten/baru', '/konten', true, (who, a) =>
    createVideoDraft(prisma, who, a, { scheduledOn: text(form, 'tanggal'), channel: text(form, 'kanal'), topic: text(form, 'topik'), durationSec: Number(text(form, 'durasi')), claimIds: form.getAll('klaim').filter((v): v is string => typeof v === 'string'), formOpen: Boolean(leadFormEntityId()) }),
  );
}
export async function updateContentAction(form: FormData) {
  const id = text(form, 'id');
  await act(pathOf(id), '/konten', false, (who, a) => updateContent(prisma, who, a, id, input(form)));
}
export async function submitContentAction(form: FormData) {
  const id = text(form, 'id');
  await act(pathOf(id), '/konten', false, (who, a) => submitContent(prisma, who, a, id));
}
export async function approveContentAction(form: FormData) {
  const id = text(form, 'id');
  await act(pathOf(id), '/konten', false, (who, a) => decideContent(prisma, who, a, id, 'APPROVED', '', text(form, 'v'), new Date(), form.getAll('lokasi').filter((v): v is string => typeof v === 'string' && ID.test(v))));
}
export async function rejectContentAction(form: FormData) {
  const id = text(form, 'id');
  await act(pathOf(id), '/konten', false, (who, a) => decideContent(prisma, who, a, id, 'REJECTED', text(form, 'catatan'), ''));
}
export async function takeBackContentAction(form: FormData) {
  const id = text(form, 'id');
  await act(pathOf(id), '/konten', false, (who, a) => takeBackContent(prisma, who, a, id));
}
export async function tayangContentAction(form: FormData) {
  const id = text(form, 'id');
  await act(pathOf(id), '/konten', false, (_who, a) => markTayang(prisma, a, id, text(form, 'hari'), text(form, 'tautan')));
}
/** AK-7a: "Minta revisi" (the note is required, the rule that failed is optional). */
export async function reviseContentAction(form: FormData) {
  const id = text(form, 'id');
  await act(pathOf(id), '/konten', false, (who, a) => requestContentRevision(prisma, who, a, id, text(form, 'catatan'), text(form, 'aturan')));
}
/** AK-7a: "Buat versi berikutnya" of a REVISI post; lands on the new draft. */
export async function nextContentVersionAction(form: FormData) {
  const id = text(form, 'id');
  await act(pathOf(id), '/konten', true, (who, a) => createNextContentVersion(prisma, who, a, id));
}
