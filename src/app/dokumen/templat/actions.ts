'use server';

// AI-24a: the writes of the template screens; each hands the decision to src/lib/docs/templates.ts.
// Nothing here approves by itself: "Setujui" is a manager's act on a template someone else submitted.
import { prisma } from '@/lib/db';
import { decideTemplate, retireTemplate, saveTemplate, seedUpsellTemplates, startTemplate, submitTemplate } from '@/lib/docs/templates';

import { applyOp, blocksFromForm } from '../../kelola-situs/form';
import { act, ID, text } from '../../klaim/act';

const idOf = (form: FormData) => {
  const id = text(form, 'templateId');
  return ID.test(id) ? id : '';
};
const pathOf = (form: FormData) => (idOf(form) ? `/dokumen/templat/${idOf(form)}` : '/dokumen/templat');

export async function startTemplateAction(form: FormData) {
  await act('/dokumen/templat', '/dokumen/templat', true, (who, a) => startTemplate(prisma, who, a, text(form, 'kind')));
}

/** Simpan, Ajukan, and the row buttons post the whole form: it is saved first, then the op is applied. */
export async function editTemplateAction(form: FormData) {
  const id = idOf(form);
  const op = text(form, 'op');
  await act(pathOf(form), '/dokumen/templat', false, async (who, a) => {
    const blocks = applyOp(blocksFromForm(form), op, text(form, 'tambah'));
    const saved = await saveTemplate(prisma, who, a, id, { title: text(form, 'judul'), blocks });
    return saved.ok && op === 'ajukan' ? submitTemplate(prisma, who, a, id) : saved;
  });
}
export async function approveTemplateAction(form: FormData) {
  await act(pathOf(form), '/dokumen/templat', false, (who, a) => decideTemplate(prisma, who, a, idOf(form), 'APPROVED', '', text(form, 'v')));
}
export async function rejectTemplateAction(form: FormData) {
  await act(pathOf(form), '/dokumen/templat', false, (who, a) => decideTemplate(prisma, who, a, idOf(form), 'REJECTED', text(form, 'catatan'), ''));
}
export async function retireTemplateAction(form: FormData) {
  await act('/dokumen/templat', '/dokumen/templat', false, (_who, a) => retireTemplate(prisma, a, idOf(form)));
}

/** AI-28: "Siapkan contoh": the two UPSELL offers as DRAFT headings. */
export async function seedUpsellAction() {
  await act('/dokumen/templat', '/dokumen/templat', true, (who, a) => seedUpsellTemplates(prisma, who, a));
}
