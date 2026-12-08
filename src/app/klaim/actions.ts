'use server';

// AI-30: the writes of the claims registry; each hands the decision to src/lib/claims/service.ts.
import { prisma } from '@/lib/db';
import { acceptSiteRisk, approveClaim, createClaim, recordLegalReview, registerProspectusVersion, revokeSiteRisk, setEndDay, submitClaim, updateClaim, withdrawClaim } from '@/lib/claims/service';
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
  figureKey: text(form, 'kunciAngka') || null,
  prospectusVersionId: text(form, 'versiProspektus') || null,
  replacesId: text(form, 'penggantiId') || null,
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
export async function setEndDayAction(form: FormData) {
  const id = text(form, 'id');
  await act(pathOf(id), '/klaim', false, (who, a) => setEndDay(prisma, who, a, id, text(form, 'hariAkhir')));
}
export async function registerVersionAction(form: FormData) {
  await act('/klaim/prospektus', '/klaim', false, (who, a) =>
    registerProspectusVersion(prisma, who, a, { label: text(form, 'nama'), sha256: text(form, 'hash'), issuedOn: text(form, 'terbit'), note: text(form, 'catatan') }),
  );
}
export async function recordReviewAction(form: FormData) {
  // One select per claim, named hasil-<claim id>; an empty one means the claim was not part of the opinion.
  const items = [...form.keys()]
    .filter((k) => k.startsWith('hasil-') && text(form, k))
    .map((k) => ({ claimId: k.slice(6), outcome: text(form, k), note: text(form, `catatan-${k.slice(6)}`) }));
  await act('/klaim/hukum', '/klaim', false, (who, a) =>
    recordLegalReview(prisma, who, a, {
      reviewerName: text(form, 'peninjau'),
      reviewerOrg: text(form, 'lembaga'),
      docRef: text(form, 'dokumen'),
      docSha256: text(form, 'hash').toLowerCase() || null,
      reviewedOn: text(form, 'tinjauan'),
      validUntil: text(form, 'berlakuSampai') || null,
      scopeNote: text(form, 'lingkup'),
      items,
    }),
  );
}
export async function acceptSiteRiskAction(form: FormData) {
  const id = text(form, 'id');
  await act(pathOf(id), '/klaim', false, (who, a) => acceptSiteRisk(prisma, who, a, id, text(form, 'setuju') === 'ya'));
}
export async function revokeSiteRiskAction(form: FormData) {
  const id = text(form, 'id');
  await act(pathOf(id), '/klaim', false, (who, a) => revokeSiteRisk(prisma, who, a, id));
}
