import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { Note } from '@/components/data-state';
import { keyReady } from '@/lib/agents/registry';
import { mayDecideClaim, mayWriteClaim } from '@/lib/claims/rules';
import { prisma } from '@/lib/db';
import { gbpConfig } from '@/lib/gbp/config';
import { GBP_DONE, GBP_ERROR, REPLY_TEXT } from '@/lib/gbp/labels';
import { reviewVersion } from '@/lib/gbp/reply';
import { locationStats } from '@/lib/gbp/stats';
import { dayLabel, span, wibDate } from '@/lib/read/format';

import { Act, Area, one, Submit } from '../calon-mitra/ui';
import { Notice, StatusChip } from '../klaim/ui';
import { gate, openTeam, TimFrame } from '../tim-ai/ui';
import { approveReplyAction, draftReplyAction, editReplyAction, rejectReplyAction, retryReplyAction, submitReplyAction } from './actions';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Reputasi' };

const avg = (n: number | null) => (n === null ? 'belum ada' : n.toFixed(1).replace('.', ','));

/** AI-20c: Google reviews per location, the agent's reply drafts and who approves them. Hidden while GBP_ENABLED is blank. */
export default async function ReputasiPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  if (!gbpConfig().enabled) notFound();
  const q = (await searchParams) ?? {};
  const { session, access } = await openTeam('/reputasi');
  const stop = gate(access);
  if (stop || access.kind !== 'ok') {
    return (
      <TimFrame section="Reputasi">
        <div className="mt-4">{stop}</div>
      </TimFrame>
    );
  }
  const now = new Date();
  const stats = await locationStats(prisma, now);
  const [reviews, state, hasKey] = await Promise.all([
    // 100 per location, so a busy place does not push the others off the page.
    Promise.all(stats.map((s) => prisma.gbpReview.findMany({ where: { locationId: s.id }, include: { reply: true }, orderBy: { createdOn: 'desc' }, take: 100 }))).then((x) => x.flat()),
    prisma.gbpState.findUnique({ where: { id: 1 } }),
    keyReady('reputasi'),
  ]);
  const cfg = gbpConfig();
  const chip = !cfg.ready ? (['PENDING', 'Belum siap'] as const) : (state?.paused ?? true) ? (['PENDING', 'Dijeda'] as const) : (['APPROVED', 'Berjalan'] as const);
  const write = mayWriteClaim(access);
  const decide = mayDecideClaim(access);
  return (
    <TimFrame section="Reputasi">
      <h1 className="type-display mt-4">Reputasi</h1>
      <p className="mt-2 max-w-3xl text-text-2">
        Ulasan Google tiap lokasi. Agen hanya menulis draf balasan; seseorang membacanya dan mengajukannya, orang lain menyetujuinya, lalu balasan terkirim otomatis bila posting tidak dijeda.
      </p>
      <div className="mt-2">
        <StatusChip status={chip[0]} text={chip[1]} />
      </div>
      {hasKey ? null : (
        <div className="mt-4">
          <Note title="Draf balasan memakai templat">Draf balasan memakai templat sampai HQ mengisi kunci LLM.</Note>
        </div>
      )}
      <Notice e={one(q.e)} ok={one(q.ok)} errors={GBP_ERROR} done={GBP_DONE} />
      {stats.length === 0 ? (
        <div className="mt-4">
          <Note title="Belum ada lokasi aktif">Aktifkan lokasi di halaman Kalender konten lebih dulu.</Note>
        </div>
      ) : null}
      {stats.map((s) => (
        <section key={s.id} className="mt-8 border-t border-ink pt-4" aria-label={s.title}>
          <h2 className="type-h2">{s.title}</h2>
          <p className="mt-2">
            Rata-rata bintang: {avg(s.avg30)} (30 hari), {avg(s.avg90)} (90 hari). Bintang 5 sampai 1: {[...s.stars].reverse().join(' / ')}.
          </p>
          <p className="mt-1">
            Belum dibalas: {s.unanswered}
            {s.oldestUnansweredAt ? `, tertua ${span(now.getTime() - s.oldestUnansweredAt.getTime())} lalu` : ''}. Median waktu balas: {s.medianReplySeconds === null ? 'belum ada' : span(s.medianReplySeconds * 1000)}.
          </p>
          <ul className="mt-4 divide-y divide-rule border-y border-rule">
            {reviews
              .filter((r) => r.locationId === s.id)
              .map((r) => {
                const p = r.reply;
                const current = reviewVersion(r.comment, r.googleUpdatedAt);
                const changed = p !== null && p.status === 'DRAFT' && p.reviewVersion !== null && p.reviewVersion !== current;
                const label = p ? (p.status === 'DRAFT' && p.author !== 'PERSON' ? 'Draf agen' : (REPLY_TEXT[p.status] ?? p.status)) : null;
                const mine = p !== null && [p.submittedBy, p.lastEditedBy].includes(session.sub);
                return (
                  <li key={r.id} className="flex flex-col gap-2 p-3">
                    <p className="type-caption text-text-2">
                      {r.rating} dari 5 bintang · {dayLabel(wibDate(r.createdOn))}
                    </p>
                    <p className="whitespace-pre-line">{r.comment ? r.comment.slice(0, 600) : 'Tanpa teks.'}</p>
                    {r.repliedExternally ? <p className="text-text-2">Sudah dibalas langsung di Google.</p> : null}
                    {!p && !r.repliedExternally && write ? (
                      <Act action={draftReplyAction} hidden={{ id: r.id }} className="flex">
                        <Submit tone="secondary">Buat draf</Submit>
                      </Act>
                    ) : null}
                    {p && !r.repliedExternally ? (
                      <div className="flex flex-col gap-2 rounded-hm border border-rule p-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusChip status={p.status === 'POSTED' ? 'APPROVED' : p.status} text={label ?? ''} />
                          {changed ? <span className="type-caption text-attention-text">Ulasan berubah</span> : null}
                          {p.status === 'POSTED' && p.reviewVersion !== null && p.reviewVersion !== current ? <span className="type-caption text-attention-text">Ulasan berubah setelah balasan terkirim: periksa</span> : null}
                          {p.errorCode === 'EDITED_ON_GOOGLE' ? <span className="type-caption text-attention-text">Balasan di Google diubah di luar sistem: periksa sebelum mengganti</span> : null}
                          {p.status === 'FAILED' ? <span className="type-caption text-text-2">Galat: {p.errorCode ?? 'tidak diketahui'}</span> : null}
                        </div>
                        <p className="whitespace-pre-line">{p.body}</p>
                        {write && ['DRAFT', 'REJECTED', 'FAILED', 'POSTED'].includes(p.status) ? (
                          <Act action={editReplyAction} hidden={{ id: p.id }}>
                            <Area label="Ubah balasan (paling banyak 1000 karakter)" name="isi" required maxLength={1000} defaultValue={p.body} />
                            <Submit tone="secondary">Ubah</Submit>
                          </Act>
                        ) : null}
                        {write && (p.status === 'DRAFT' || p.status === 'REJECTED') ? (
                          <Act action={submitReplyAction} hidden={{ id: p.id }} className="flex">
                            <Submit>Ajukan</Submit>
                          </Act>
                        ) : null}
                        {p.status === 'PENDING' && decide ? (
                          mine ? (
                            <p>Anda yang mengajukan atau mengubah balasan ini, jadi orang lain yang menyetujuinya.</p>
                          ) : (
                            <div className="flex flex-wrap gap-4">
                              <Act action={approveReplyAction} hidden={{ id: p.id, v: current }} className="flex">
                                <Submit>Setujui</Submit>
                              </Act>
                              <Act action={rejectReplyAction} hidden={{ id: p.id }} className="flex">
                                <Submit tone="secondary">Tolak</Submit>
                              </Act>
                            </div>
                          )
                        ) : null}
                        {p.status === 'PENDING' && !decide ? <p>Menunggu persetujuan pemegang hak aiTeamManage.</p> : null}
                        {p.status === 'FAILED' && write ? (
                          <Act action={retryReplyAction} hidden={{ id: p.id }} className="flex">
                            {p.errorCode === 'AMBIGUOUS' || p.errorCode === 'EDITED_ON_GOOGLE' ? (
                              <label className="flex min-h-11 items-center gap-2">
                                <input type="checkbox" name="sudah" value="ya" />
                                <span>{p.errorCode === 'AMBIGUOUS' ? 'Saya sudah memeriksa Google, balasan ini belum ada' : 'Saya sudah membaca balasan di Google dan ingin menggantinya'}</span>
                              </label>
                            ) : null}
                            <Submit tone="secondary">Coba lagi</Submit>
                          </Act>
                        ) : null}
                      </div>
                    ) : null}
                  </li>
                );
              })}
          </ul>
        </section>
      ))}
    </TimFrame>
  );
}
