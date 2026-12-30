import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { AD_DONE, AD_ERROR } from '@/lib/ads/labels';
import { adsOn, gateLegalOpen, gateRiskOpen, RISK_STATEMENT, RISK_STATEMENT_VERSION } from '@/lib/ads/rules';
import { mayDecideClaim } from '@/lib/claims/rules';
import { prisma } from '@/lib/db';
import { longDate, wibClock, wibDate } from '@/lib/read/format';

import { Act, Field, one, Pick, shortId, Submit } from '../../calon-mitra/ui';
import { Notice } from '../../klaim/ui';
import { gate, openTeam, TimFrame } from '../../tim-ai/ui';
import { saveGateAction } from '../varian-actions';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Gerbang iklan' };

const H2 = 'type-h2 mt-8 border-t border-ink pt-4';
const KIND_TEXT: Record<string, string> = {
  LEGAL_SET: 'Pendapat hukum dicatat',
  LEGAL_CLEARED: 'Pendapat hukum dicabut',
  META_SET: 'Akun bisnis Meta dicatat',
  META_CLEARED: 'Akun bisnis Meta dicabut',
  RISK_ACCEPTED: 'Risiko diterima pemilik dicatat',
  RISK_REVOKED: 'Risiko diterima pemilik dicabut',
};

/** AI-30c: the two facts that must hold before any ad is marked live: a recorded legal opinion that covers ads, and a verified Meta business account. Off until ADS_ENABLED. */
export default async function GerbangPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  if (!adsOn()) notFound();
  const q = (await searchParams) ?? {};
  const { session, access } = await openTeam('/iklan/gerbang');
  const stop = gate(access);
  if (stop || access.kind !== 'ok') {
    return (
      <TimFrame section="Iklan">
        <div className="mt-4">{stop}</div>
      </TimFrame>
    );
  }
  const today = wibDate(Date.now());
  const g = await prisma.adGate.findUnique({ where: { id: 1 }, include: { legalReview: true } });
  const events = await prisma.adGateEvent.findMany({ orderBy: { at: 'desc' }, take: 20 });
  const manage = mayDecideClaim(access);
  const reviews = manage ? await prisma.legalReview.findMany({ orderBy: [{ reviewedOn: 'desc' }, { recordedAt: 'desc' }], take: 50 }) : [];
  const legalOpen = !!g && gateLegalOpen(g, g.legalReview?.validUntil ?? null, today);
  const metaOpen = !!g && g.metaAccountRef !== null;
  const riskRecorded = !!g?.riskAcceptedBy && !!g.riskAcceptedAt;
  const riskCurrent = !!g && gateRiskOpen(g);
  const owner = access.role === 'SUPER_ADMIN';
  return (
    <TimFrame section="Iklan">
      <h1 className="type-display mt-4">Gerbang iklan</h1>
      <p className="mt-2 max-w-3xl text-text-2">
        Iklan boleh disiapkan dan disetujui kapan saja, tetapi hanya bisa ditandai sudah tayang bila pendapat hukum yang masih berlaku (atau risiko diterima pemilik) dan akun bisnis Meta yang terverifikasi sudah dicatat di sini, dan setiap klaim yang dikutip lolos tinjauan hukum atau tercakup risiko diterima. Halaman ini tidak menayangkan apa pun.
      </p>
      <Notice e={one(q.e)} ok={one(q.ok)} errors={AD_ERROR} done={AD_DONE} />

      <h2 className={H2}>Pendapat hukum</h2>
      <p className="mt-2">
        {g?.legalReview
          ? `${legalOpen ? 'Berlaku' : 'Sudah lewat'}: ${g.legalReview.reviewerName}${g.legalReview.reviewerOrg ? `, ${g.legalReview.reviewerOrg}` : ''}, ${g.legalReview.docRef}, ditinjau ${longDate(g.legalReview.reviewedOn)}${g.legalReview.validUntil ? `, berlaku sampai ${longDate(g.legalReview.validUntil)}` : ''}.`
          : 'Belum dicatat.'}
      </p>
      {manage ? (
        <p className="mt-2 max-w-3xl text-text-2">
          Yang mencatat memastikan sendiri bahwa tinjauan itu mencakup iklan (lihat cakupannya); sistem hanya mencatat siapa yang memastikan. Pendapat hukum dan akun Meta dicatat dua orang berbeda, dan yang mencatat pendapat hukum tidak menandai iklan tayang.
        </p>
      ) : null}
      {manage ? (
        <Act action={saveGateAction} hidden={{ aksi: 'LEGAL_SET' }} className="mt-3 flex max-w-xl flex-col gap-3">
          <Pick
            label="Tinjauan hukum yang mencakup iklan"
            name="tinjauan"
            options={Object.fromEntries(reviews.map((r) => [r.id, `${longDate(r.reviewedOn)}: ${r.reviewerName}, ${r.docRef} (cakupan: ${r.scopeNote})`]))}
            empty="Pilih tinjauan"
          />
          <div className="flex gap-3">
            <Submit>Catat pendapat hukum</Submit>
          </div>
        </Act>
      ) : null}
      {manage && g?.legalReviewId ? (
        <Act action={saveGateAction} hidden={{ aksi: 'LEGAL_CLEARED' }}>
          <div>
            <Submit tone="secondary">Cabut pendapat hukum</Submit>
          </div>
        </Act>
      ) : null}

      <h2 className={H2}>Risiko diterima pemilik</h2>
      <p className="mt-2 max-w-3xl text-text-2">Pengganti pendapat hukum, hanya bila pemilik memilihnya. Akun bisnis Meta tetap wajib. Ini bukan tinjauan hukum dan tidak dicatat sebagai tinjauan hukum. Yang mencatatnya tidak mencatat akun Meta dan tidak menandai iklan tayang.</p>
      <blockquote className="mt-2 max-w-3xl border-l-2 border-ink pl-4">{RISK_STATEMENT}</blockquote>
      <p className="mt-2">
        {riskRecorded
          ? `${riskCurrent ? 'Tercatat' : 'Tercatat untuk versi lama, tidak berlaku'}: oleh ${g!.riskAcceptedBy === session.sub ? 'Anda' : shortId(g!.riskAcceptedBy!)}, ${longDate(wibDate(g!.riskAcceptedAt!))} ${wibClock(g!.riskAcceptedAt!)}, versi pernyataan ${g!.riskStatementVersion}.`
          : 'Belum dicatat.'}
      </p>
      {owner && !riskCurrent ? (
        <Act action={saveGateAction} hidden={{ aksi: 'RISK_ACCEPTED' }}>
          <label className="flex items-start gap-2">
            <input type="checkbox" name="setuju" value="ya" required className="mt-1" />
            <span>Saya setuju (pernyataan versi {RISK_STATEMENT_VERSION})</span>
          </label>
          <div>
            <Submit>Catat risiko diterima</Submit>
          </div>
        </Act>
      ) : null}
      {owner && riskRecorded ? (
        <Act action={saveGateAction} hidden={{ aksi: 'RISK_REVOKED' }}>
          <p className="max-w-3xl text-text-2">Mencabut hanya menutup penandaan tayang yang baru. Iklan yang sudah ditandai tayang tetap tayang.</p>
          <div>
            <Submit tone="secondary">Cabut</Submit>
          </div>
        </Act>
      ) : null}
      {!owner ? <p className="mt-2 text-text-2">Hanya SUPER_ADMIN yang mencatat atau mencabut risiko diterima.</p> : null}

      <h2 className={H2}>Akun bisnis Meta</h2>
      <p className="mt-2">{metaOpen ? `Akun ${g?.metaAccountRef}, terverifikasi ${longDate(g!.metaVerifiedOn!)}.` : 'Belum dicatat.'}</p>
      {manage ? (
        <Act action={saveGateAction} hidden={{ aksi: 'META_SET' }}>
          <Field label="ID akun bisnis Meta (bukan rahasia)" name="akun" required maxLength={30} hint="5 sampai 30 angka." />
          <Field label="Hari verifikasi bisnis" name="hari" type="date" required />
          <div>
            <Submit>Catat akun Meta</Submit>
          </div>
        </Act>
      ) : null}
      {manage && metaOpen ? (
        <Act action={saveGateAction} hidden={{ aksi: 'META_CLEARED' }}>
          <div>
            <Submit tone="secondary">Cabut akun Meta</Submit>
          </div>
        </Act>
      ) : null}
      {!manage ? <p className="mt-4 text-text-2">Gerbang diisi oleh pemegang hak aiTeamManage (Direksi, SUPER_ADMIN).</p> : null}

      <h2 className={H2}>Riwayat</h2>
      {events.length === 0 ? <p className="mt-2">Belum ada perubahan.</p> : null}
      <ul className="mt-2 list-disc pl-6">
        {events.map((e) => (
          <li key={e.id}>
            {longDate(wibDate(e.at))} {wibClock(e.at)}: {KIND_TEXT[e.kind] ?? e.kind} oleh {e.by === session.sub ? 'Anda' : shortId(e.by)}
            {e.detail ? ` (${e.detail})` : ''}
          </li>
        ))}
      </ul>
    </TimFrame>
  );
}
