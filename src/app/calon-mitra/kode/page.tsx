import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { Note } from '@/components/data-state';
import { ATTR_DONE, ATTR_ERROR, CODE_STATUS, HOLDER_KIND } from '@/lib/attribution/labels';
import { codeCounts } from '@/lib/attribution/report';
import { attributionOn } from '@/lib/attribution/rules';
import { prisma } from '@/lib/db';
import { withLegalEntities } from '@/lib/legal-entity-scope';

import { Notice } from '../../klaim/ui';
import { Act, Field, Pick, blocked, CrmFrame, one, openCrm, SubNav, Submit } from '../ui';
import { codeStatusAction, issueCodeAction, removeCodeAction } from './actions';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Kode referral calon mitra' };

/** AI-17a: the referral codes of a legal entity (Marketing issues them), with how many calon mitra each brought. No reward in this version. Off until ATTRIBUTION_ENABLED. */
export default async function KodePage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  if (!attributionOn()) notFound();
  const q = (await searchParams) ?? {};
  const { access } = await openCrm('/calon-mitra/kode');
  const stop = blocked(access, false);
  if (stop || access.kind !== 'full') {
    return (
      <CrmFrame access={access}>
        <div className="mt-4">{stop}</div>
      </CrmFrame>
    );
  }
  const base = (process.env.AI_WEB_URL ?? '').replace(/\/+$/, '');
  const sections = await Promise.all(
    access.legalEntities.map(async (e) => {
      const [codes, partners, counts] = await Promise.all([
        withLegalEntities(prisma, [e.id], (tx) => tx.referralCode.findMany({ orderBy: [{ status: 'asc' }, { issuedAt: 'desc' }], take: 300 })),
        withLegalEntities(prisma, [e.id], (tx) => tx.prospect.findMany({ where: { stage: { in: ['WON', 'ONBOARDING'] } }, select: { id: true, fullName: true }, orderBy: { fullName: 'asc' }, take: 200 })),
        codeCounts(prisma, e.id),
      ]);
      return { e, codes, partners, counts };
    }),
  );
  return (
    <CrmFrame access={access}>
      <SubNav access={access} current="kode" />
      <Notice e={one(q.e)} ok={one(q.ok)} errors={ATTR_ERROR} done={ATTR_DONE} />
      <h1 className="type-display mt-4">Kode referral calon mitra</h1>
      <p className="mt-2 text-text-2">
        Satu kode menandai siapa yang membawa calon mitra: dimasukkan di kolom Kode referensi pada formulir, lewat tautan, atau di baris Kode pada WhatsApp. Belum ada imbalan; imbalan hanya boleh diumumkan setelah
        ada klaim yang disetujui.
      </p>
      {sections.map(({ e, codes, partners, counts }) => (
        <section key={e.id} className="mt-8 border-t border-ink pt-4">
          <h2 className="type-h2">{e.name}</h2>
          <Act action={issueCodeAction} hidden={{ be: e.id }} className="mt-4 flex max-w-xl flex-col gap-3">
            <Pick label="Jenis pemegang" name="jenis" options={HOLDER_KIND} />
            <Pick label="Mitra (bila pemegangnya mitra)" name="mitra" options={Object.fromEntries(partners.map((p) => [p.id, p.fullName]))} empty="Bukan mitra: isi label di bawah" />
            <Field label="Label pemegang (paling banyak 80 karakter)" name="label" required maxLength={80} hint="Ketik sendiri, misalnya Mitra Bekasi Timur. Bukan nama orang, tanpa nomor telepon, email atau tautan." />
            <Field label="Catatan (opsional)" name="catatan" maxLength={200} />
            <div>
              <Submit>Terbitkan</Submit>
            </div>
          </Act>
          {codes.length === 0 ? (
            <div className="mt-4">
              <Note title="Belum ada kode referral">Terbitkan kode pertama di atas. Satu pemegang paling banyak dua kode.</Note>
            </div>
          ) : (
            <ul className="mt-4 divide-y divide-rule border-y border-rule">
              {codes.map((c) => {
                const n = counts.get(c.id) ?? { leads: 0, qualified: 0, won: 0 };
                return (
                  <li key={c.id} className="flex flex-col gap-2 p-3">
                    <p>
                      <span className="font-semibold">{c.holderLabel}</span> · {HOLDER_KIND[c.holderKind]} · {CODE_STATUS[c.status]}
                    </p>
                    <p className="type-caption text-text-2">
                      Kode: <code>ref-{c.code}</code>
                      {c.status === 'ACTIVE' && base ? <> · tautan: <code>{base}/daftar-mitra?ref={c.code}</code></> : null}
                    </p>
                    <p className="type-caption text-text-2">
                      Calon mitra {n.leads} · berkualitas {n.qualified} · menang {n.won}
                    </p>
                    <div className="flex flex-wrap gap-3">
                      {c.status === 'ACTIVE' ? (
                        <Act action={codeStatusAction} hidden={{ be: e.id, id: c.id, ke: 'PAUSED' }} className="inline">
                          <Submit tone="secondary">Jeda</Submit>
                        </Act>
                      ) : null}
                      {c.status === 'PAUSED' ? (
                        <Act action={codeStatusAction} hidden={{ be: e.id, id: c.id, ke: 'ACTIVE' }} className="inline">
                          <Submit tone="secondary">Aktifkan</Submit>
                        </Act>
                      ) : null}
                      {c.status !== 'RETIRED' ? (
                        <Act action={codeStatusAction} hidden={{ be: e.id, id: c.id, ke: 'RETIRED' }} className="inline">
                          <Submit tone="secondary">Cabut</Submit>
                        </Act>
                      ) : (
                        <Act action={removeCodeAction} hidden={{ be: e.id, id: c.id }} className="inline">
                          <Submit tone="secondary">Hapus</Submit>
                        </Act>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      ))}
    </CrmFrame>
  );
}
