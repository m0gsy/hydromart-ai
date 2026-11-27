'use server';

// AI-30: the writes of the competitor register; each hands the decision to src/lib/competitors/service.ts.
import { addCompetitor, addSighting, deleteSighting, leaveRegister } from '@/lib/competitors/service';
import { prisma } from '@/lib/db';

import { act, text } from '../klaim/act';

const price = (form: FormData): number | null => {
  const raw = text(form, 'harga').replace(/[.\s]/g, '');
  return raw === '' ? null : /^[0-9]+$/.test(raw) ? Number(raw) : Number.NaN;
};

export async function addCompetitorAction(form: FormData) {
  await act('/pesaing', '/pesaing', false, async (who, a) => {
    const r = await addCompetitor(prisma, who, a, {
      name: text(form, 'nama'),
      brand: text(form, 'merek'),
      kind: text(form, 'jenis'),
      kecamatanCode: text(form, 'kecamatan'),
      kelurahanCode: null,
      source: text(form, 'sumber'),
      note: text(form, 'catatan'),
    });
    return r.ok ? { ok: true, done: r.done, id: '' } : r;
  });
}
export async function addSightingAction(form: FormData) {
  await act('/pesaing', '/pesaing', false, async (who, a) => {
    const r = await addSighting(prisma, who, a, text(form, 'pesaing'), {
      seenOn: text(form, 'hari'),
      product: text(form, 'produk'),
      priceIdr: price(form),
      sourceUrl: text(form, 'tautan') || null,
      note: text(form, 'catatan'),
    });
    return r.ok ? { ok: true, done: r.done, id: '' } : r;
  });
}
export async function deleteSightingAction(form: FormData) {
  await act('/pesaing', '/pesaing', false, async (_who, a) => {
    const r = await deleteSighting(prisma, a, text(form, 'id'));
    return r.ok ? { ok: true, done: r.done, id: '' } : r;
  });
}
export async function deactivateCompetitorAction(form: FormData) {
  await act('/pesaing', '/pesaing', false, async (_who, a) => {
    const r = await leaveRegister(prisma, a, 'deactivate', text(form, 'id'), text(form, 'alasan'));
    return r.ok ? { ok: true, done: r.done, id: '' } : r;
  });
}
export async function eraseCompetitorAction(form: FormData) {
  await act('/pesaing', '/pesaing', false, async (_who, a) => {
    const r = await leaveRegister(prisma, a, 'erase', text(form, 'id'), text(form, 'alasan'));
    return r.ok ? { ok: true, done: r.done, id: '' } : r;
  });
}
