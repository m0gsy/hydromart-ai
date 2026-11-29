import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { prisma } from '@/lib/db';
import { quotesEnabled } from '@/lib/docs/config';
import { DOC_DONE, DOC_ERROR } from '@/lib/docs/labels';
import { getDocSettings, mayEditDocSettings } from '@/lib/docs/settings';

import { Act, Area, blocked, CrmFrame, Field, one, openCrm, Submit } from '../../calon-mitra/ui';
import { Notice } from '../../klaim/ui';
import { saveDocSettingsAction } from './actions';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Setelan dokumen' };

/** AI-24a: per legal entity, the validity of a quote now and the numbers AI-25 will read. SUPER_ADMIN and Finance edit; others only read. */
export default async function SetelanDokumenPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  if (!quotesEnabled()) notFound();
  const q = (await searchParams) ?? {};
  const { session, access } = await openCrm('/dokumen/setelan');
  const stop = blocked(access, false);
  if (stop || access.kind !== 'full') {
    return (
      <CrmFrame access={access}>
        <div className="mt-4">{stop}</div>
      </CrmFrame>
    );
  }
  const ids = access.legalEntities.map((e) => e.id);
  const edit = mayEditDocSettings(session.role);
  const rows = await Promise.all(access.legalEntities.map(async (e) => ({ e, s: await getDocSettings(prisma, ids, e.id) })));
  return (
    <CrmFrame access={access}>
      <h1 className="type-display mt-4">Setelan dokumen</h1>
      <p className="mt-2 max-w-3xl text-text-2">Masa berlaku penawaran dipakai sekarang. Jatuh tempo invoice, PPN, awalan nomor invoice, dan identitas pajak dibaca oleh invoice. PPN dalam basis poin (1100 = 11 persen). Hanya SUPER_ADMIN dan Keuangan yang mengubah.</p>
      <Notice e={one(q.e)} ok={one(q.ok)} errors={DOC_ERROR} done={DOC_DONE} />
      {rows.map(({ e, s }) => (
        <section key={e.id} className="mt-6 border-t border-ink pt-4">
          <h2 className="type-h2">{e.name}</h2>
          {edit ? (
            <Act action={saveDocSettingsAction} hidden={{ entity: e.id }}>
              <Field label="Masa berlaku penawaran, hari (7 sampai 30)" name="hariPenawaran" type="number" min={7} max={30} required defaultValue={s.quoteValidDays} />
              <Field label="Jatuh tempo invoice, hari (3 sampai 30)" name="hariInvoice" type="number" min={3} max={30} required defaultValue={s.invoiceDueDays} />
              <Field label="PPN, basis poin (0 sampai 2000)" name="ppnBp" type="number" min={0} max={2000} required defaultValue={s.ppnBp} />
              <label className="flex items-center gap-2">
                <input type="checkbox" name="pkp" defaultChecked={s.isPkp} />
                <span>PT ini Pengusaha Kena Pajak (PKP)</span>
              </label>
              <Field label="NPWP" name="npwp" maxLength={40} defaultValue={s.npwp} />
              <Field label="Awalan nomor invoice (3 sampai 5 huruf kapital, mis. HKP)" name="awalan" maxLength={5} defaultValue={s.invoicePrefix} />
              <Area label="Alamat badan hukum" name="alamat" maxLength={300} defaultValue={s.legalAddress} />
              <div>
                <Submit>Simpan</Submit>
              </div>
            </Act>
          ) : (
            <p className="mt-2 text-text-2">{`Penawaran berlaku ${s.quoteValidDays} hari, invoice jatuh tempo ${s.invoiceDueDays} hari, PPN ${s.ppnBp} basis poin. Peran Anda tidak mengubah setelan.`}</p>
          )}
        </section>
      ))}
    </CrmFrame>
  );
}
