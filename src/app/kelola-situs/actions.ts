'use server';

// AI-15 (PR-S2): the writes of the site CMS; each hands the decision to src/lib/site/service.ts.
// Nothing here publishes by itself: "Tayangkan" is a manager's act on a version someone else approved.
import { prisma } from '@/lib/db';
import { decideVersion, publishVersion, retireVersion, saveVersion, startVersion, submitVersion } from '@/lib/site/service';
import { pageBySlug } from '@/site/pages';

import { act, ID, text } from '../klaim/act';
import { applyOp, blocksFromForm } from './form';

const pathOf = (form: FormData) => {
  const slug = text(form, 'slug');
  return pageBySlug(slug) ? `/kelola-situs/${slug}` : '/kelola-situs';
};
const idOf = (form: FormData) => {
  const id = text(form, 'versionId');
  return ID.test(id) ? id : '';
};

export async function startVersionAction(form: FormData) {
  await act(pathOf(form), '/kelola-situs', false, (who, a) => startVersion(prisma, who, a, text(form, 'slug')));
}

/** Simpan, Ajukan, and the row buttons (up, down, delete, add) all post the whole form: it is saved first, then the op is applied. */
export async function editVersionAction(form: FormData) {
  const id = idOf(form);
  const op = text(form, 'op');
  await act(pathOf(form), '/kelola-situs', false, async (who, a) => {
    const blocks = applyOp(blocksFromForm(form), op, text(form, 'tambah'));
    const saved = await saveVersion(prisma, who, a, id, { title: text(form, 'judul'), metaTitle: text(form, 'metaJudul'), metaDescription: text(form, 'metaDeskripsi'), blocks });
    return saved.ok && op === 'ajukan' ? submitVersion(prisma, who, a, id) : saved;
  });
}
export async function approveVersionAction(form: FormData) {
  await act(pathOf(form), '/kelola-situs', false, (who, a) => decideVersion(prisma, who, a, idOf(form), 'APPROVED', '', text(form, 'v')));
}
export async function rejectVersionAction(form: FormData) {
  await act(pathOf(form), '/kelola-situs', false, (who, a) => decideVersion(prisma, who, a, idOf(form), 'REJECTED', text(form, 'catatan'), ''));
}
export async function publishVersionAction(form: FormData) {
  await act(pathOf(form), '/kelola-situs', false, (who, a) => publishVersion(prisma, who, a, idOf(form)));
}
export async function retireVersionAction(form: FormData) {
  await act(pathOf(form), '/kelola-situs', false, (who, a) => retireVersion(prisma, who, a, idOf(form), text(form, 'catatan')));
}
