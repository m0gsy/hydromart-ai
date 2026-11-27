'use server';

// AI-30: the writes of the claims registry; each hands the decision to src/lib/claims/service.ts.
import { prisma } from '@/lib/db';
import { approveClaim, createClaim, submitClaim, updateClaim, withdrawClaim } from '@/lib/claims/service';
import type { ClaimInput } from '@/lib/claims/rules';

import { act, ID, text } from './act';

const input = (form: FormData): ClaimInput => ({
  text: text(form, 'teks'),
  category: text(form, 'kategori'),
  sourceKind: text(form, 'jenisSumber'),
  sourceRef: text(form, 'sumber'),
  sourceSha256: text(form, 'hash').toLowerCase() || null,
  validFrom: text(form, 'berlakuDari'),
  validTo: text(form, 'berlakuSampai') || null,
});
const pathOf = (id: string) => (ID.test(id) ? `/klaim/${id}` : '/klaim');

export async function createClaimAction(form: FormData) {
  await act('/klaim/baru', '/klaim', true, (who, a) => createClaim(prisma, who, a, input(form)));
}
export async function updateClaimAction(form: FormData) {
  const id = text(form, 'id');
  await act(pathOf(id), '/klaim', false, (who, a) => updateClaim(prisma, who, a, id, input(form)));
}
export async function submitClaimAction(form: FormData) {
  const id = text(form, 'id');
  await act(pathOf(id), '/klaim', false, (who, a) => submitClaim(prisma, who, a, id));
}
export async function approveClaimAction(form: FormData) {
  const id = text(form, 'id');
  await act(pathOf(id), '/klaim', false, (who, a) => approveClaim(prisma, who, a, id, text(form, 'v')));
}
export async function withdrawClaimAction(form: FormData) {
  const id = text(form, 'id');
  await act(pathOf(id), '/klaim', false, (who, a) => withdrawClaim(prisma, who, a, id, text(form, 'alasan')));
}
