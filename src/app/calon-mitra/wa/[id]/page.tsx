import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { ReplyBox } from '@/app/cs/reply-box';
import { Chip } from '@/components/data-state';
import { Link } from '@/components/ui';
import { assistReady } from '@/lib/assist/switches';
import { picCandidates } from '@/lib/crm/pics';
import { prisma } from '@/lib/db';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { dayMonth, wibClock, wibDate } from '@/lib/read/format';
import { waConfig } from '@/lib/wa/config';
import { openThread, revealPhone, type Message } from '@/lib/wa/cs';
import { CLOSE_LABEL, CLOSE_REASONS, firstWord, maskPhone, REOPEN_DAYS, REPLY_MAX, showPhone } from '@/lib/wa/cs-rules';
import { bookingLink, bookingOn, clockOf, dateOf, liveBooking } from '@/lib/wa/sales/booking';
import { approvedTemplates, chatFacts } from '@/lib/wa/sales/inbox';
import { SLA_KIND, SLA_TEXT, slaLevel } from '@/lib/wa/sales/inbox-rules';
import { windowLeft } from '@/lib/wa/window';

import { AssistPanel, replyFill } from '../../../asisten/draf-panel';
import { Act, one, Pick, picOptions, Submit } from '../../ui';
import { CrmFrame, openCrm, SubNav } from '../../ui';
import { automationAction, closeAction, passAction, releaseAction, reopenAction, replyAction, stopRunsAction, takeAction, templateAction } from '../actions';
import { SalesStateChip, waGate, WaResult } from '../ui';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Percakapan calon mitra' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const at = (d: Date) => `${dayMonth(wibDate(d))}, ${wibClock(d)}`;
const TICK: Record<string, string> = { QUEUED: 'Antre', SENT: 'Terkirim', DELIVERED: 'Sampai', READ: 'Dibaca', FAILED: 'Gagal', CANCELLED: 'Dibatalkan', RECEIVED: '' };

function label(m: Message, name: string | null, holder: string | null, assigned: string | null): string {
  if (m.sender === 'CUSTOMER') return firstWord(name);
  if (m.sender === 'BOT') return 'Bot';
  if (m.sender === 'SYSTEM') return 'Sistem';
  return m.senderAccount && m.senderAccount === holder && assigned ? assigned : `Sales ${m.senderAccount?.slice(0, 8) ?? ''}`.trim();
}
const shown = (m: Message) => (m.kind === 'UNSUPPORTED' ? '(pesan bukan teks)' : m.kind === 'INTERACTIVE' ? (m.direction === 'IN' ? '(memilih salah satu tombol)' : '(pilihan tombol dari bot)') : (m.body ?? '(isi sudah dihapus)'));

/** SA-3: one chat of number 3. The only screen that shows message text; the full number only after an audited reveal. */
export default async function SalesThreadPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const q = (await searchParams) ?? {};
  const { session, access } = await openCrm(`/calon-mitra/wa/${id}`);
  const cfg = waConfig(process.env, 'SALES');
  const stop = waGate(access, cfg);
  // Names, numbers and text are `full` only: aggregate and everyone else see no chat.
  if (stop || !cfg.ready || access.kind !== 'full') {
    return (
      <CrmFrame access={access}>
        <SubNav access={access} current="wa" />
        <div className="mt-4">{stop ?? <p className="text-text-2">Peran Anda hanya boleh melihat jumlah.</p>}</div>
      </CrmFrame>
    );
  }
  const deps = { db: prisma, cfg };
  const who = { id: session.sub, name: 'Sales', reply: true, manage: false };
  const thread = await openThread(deps, who, id);
  if (!thread) notFound();
  const [facts, people, templates] = await Promise.all([chatFacts(deps, id), picCandidates(session.token), approvedTemplates(deps)]);
  const now = new Date();
  // SA-6: the booking chip, and the signed link Sales may send to someone who has no chat to be offered slots in (booking on only).
  const booking = bookingOn() && facts?.prospectId ? await withLegalEntities(prisma, [cfg.legalEntityId], (tx) => liveBooking(tx, facts.prospectId!)) : null;
  const link = bookingOn() && facts?.prospectId && !booking ? bookingLink(facts.prospectId) : null;
  const left = windowLeft(thread.windowUntil, now);
  const revealed = one(q.nomor) === '1' ? await revealPhone(deps, who, id) : null;
  const mine = thread.state === 'WITH_CS' && thread.assignedTo === session.sub;
  const open = thread.state === 'WAITING_CS' || thread.state === 'WITH_CS';
  const canReopen = thread.state === 'CLOSED' && thread.closedAt !== null && now.getTime() - thread.closedAt.getTime() <= REOPEN_DAYS * 86_400_000;
  const requestId = crypto.randomUUID();
  const assistant = { audience: 'SALES' as const, conversationId: id, entityId: cfg.legalEntityId, personId: session.sub, name: firstWord(facts?.prospectName ?? thread.profileName), q, path: `/calon-mitra/wa/${id}` };
  const fill = mine ? await replyFill(assistant) : undefined;
  const level = thread.waitMinutes === null ? null : slaLevel(thread.waitMinutes);
  const name = facts?.prospectName ?? thread.profileName;

  return (
    <CrmFrame access={access}>
      <SubNav access={access} current="wa" />
      <p className="mt-4">
        <Link variant="action" href="/calon-mitra/wa">
          Kembali ke inbox
        </Link>
      </p>
      <h1 className="type-display mt-2">
        {revealed ? showPhone(revealed) : maskPhone(thread.phone)} · {firstWord(name)}
      </h1>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <SalesStateChip state={thread.state} />
        {level ? <Chip kind={SLA_KIND[level]}>{SLA_TEXT[level]}</Chip> : null}
        <Chip kind={left ? 'complete' : 'hold'}>{left ? `Jendela terbuka, sisa ${left}` : 'Jendela 24 jam tutup: kirim template'}</Chip>
        {facts?.stopped ? <Chip kind="hold">STOP</Chip> : null}
        {facts?.automationPaused ? <Chip kind="note">Otomatisasi dijeda</Chip> : null}
        {booking ? <Chip kind="complete">{`Jadwal ${dateOf(booking.slot.startsAt)}, ${clockOf(booking.slot.startsAt)} WIB`}</Chip> : null}
        {facts?.runs.map((r) => (
          <Chip key={r.id} kind="note">
            {r.label}
          </Chip>
        ))}
        {thread.assignedName ? <span className="text-text-2">Dipegang {thread.assignedName}</span> : null}
        {facts?.prospectId ? (
          <Link variant="action" href={`/calon-mitra/${facts.prospectId}`}>
            Buka calon mitra
          </Link>
        ) : null}
        {!revealed ? (
          <Link variant="action" href={`/calon-mitra/wa/${id}?nomor=1`}>
            Lihat nomor
          </Link>
        ) : null}
      </div>
      <WaResult e={one(q.e)} ok={one(q.ok)} takenBy={thread.assignedName} />
      {link ? (
        <p className="type-caption mt-2 break-all text-label">
          Tautan jadwal untuk calon mitra ini (7 hari, kirim sendiri): <code>{link}</code>
        </p>
      ) : null}

      <section className="mt-6 border-t border-ink pt-4" aria-label="Percakapan">
        <h2 className="type-h2">Pesan</h2>
        {thread.messages.length === 0 ? (
          <p className="mt-2 text-text-2">Belum ada pesan.</p>
        ) : (
          <ol className="mt-3 flex max-w-2xl flex-col gap-3">
            {thread.messages.map((m) => (
              <li key={m.id} className={`rounded-hm border p-3 ${m.sender === 'BOT' ? 'border-rule bg-paper text-text-2' : m.direction === 'OUT' ? 'border-data' : 'border-ink'}`}>
                <p className="type-caption text-label">
                  {label(m, name, thread.assignedTo, thread.assignedName)} · {at(m.createdAt)}
                  {m.direction === 'OUT' && TICK[m.status] ? ` · ${TICK[m.status]}${m.errorCode ? ` (${m.errorCode})` : ''}` : ''}
                </p>
                <p className="mt-1 whitespace-pre-wrap break-words">{shown(m)}</p>
              </li>
            ))}
          </ol>
        )}
      </section>

      <section className="mt-6 border-t border-ink pt-4" aria-label="Tindakan">
        <h2 className="type-h2">Tindakan</h2>
        <div className="mt-2 flex flex-wrap items-end gap-4">
          {open && (thread.state === 'WAITING_CS' || thread.assignedTo === null) && (thread.assignedTo === null || thread.assignedTo === session.sub) ? (
            <Act action={takeAction} hidden={{ id }} className="flex">
              <Submit>Ambil</Submit>
            </Act>
          ) : null}
          {mine ? (
            <Act action={releaseAction} hidden={{ id }} className="flex">
              <Submit tone="secondary">Lepas ke antrean</Submit>
            </Act>
          ) : null}
          {open && facts?.prospectId && (thread.assignedTo === null || thread.assignedTo === session.sub) ? (
            <Act action={passAction} hidden={{ id }} className="flex items-end gap-2">
              <Pick label="Alihkan ke PIC lain" name="pic" options={picOptions(people, session.sub)} defaultValue={session.sub} />
              <Submit tone="secondary">Alihkan</Submit>
            </Act>
          ) : null}
          {open ? (
            <Act action={automationAction} hidden={{ id, aksi: facts?.automationPaused ? 'lanjut' : 'jeda' }} className="flex">
              <Submit tone="secondary">{facts?.automationPaused ? 'Lanjutkan otomatisasi' : 'Jeda otomatisasi'}</Submit>
            </Act>
          ) : null}
          {open && facts && facts.runs.length > 0 ? (
            <Act action={stopRunsAction} hidden={{ id }} className="flex">
              <Submit tone="secondary">Hentikan otomatisasi</Submit>
            </Act>
          ) : null}
          {open && (thread.assignedTo === null || thread.assignedTo === session.sub) ? (
            <Act action={closeAction} hidden={{ id }} className="flex items-end gap-2">
              <Pick label="Alasan" name="alasan" options={CLOSE_LABEL} defaultValue={CLOSE_REASONS[0]} />
              <Submit tone="secondary">Tutup</Submit>
            </Act>
          ) : null}
          {canReopen ? (
            <Act action={reopenAction} hidden={{ id }} className="flex">
              <Submit>Buka lagi</Submit>
            </Act>
          ) : null}
        </div>
        {thread.state === 'CLOSED' && !canReopen ? <p className="mt-2 text-text-2">Percakapan ditutup lebih dari {REOPEN_DAYS} hari lalu. Pesan baru dari calon mitra membuka percakapan baru.</p> : null}
      </section>

      {assistReady() && (mine || access.settings) ? <AssistPanel {...assistant} /> : null}

      {mine ? (
        <section className="mt-6 border-t border-ink pt-4" aria-label="Balas">
          <h2 className="type-h2">Balas</h2>
          {left ? (
            <ReplyBox key={fill ?? ''} initial={fill} action={replyAction} id={id} requestId={requestId} canned={[]} max={REPLY_MAX} />
          ) : (
            <>
              <p className="mt-2 text-text-2">Jendela 24 jam tutup: kirim template. Hanya template yang disetujui Meta yang boleh dikirim, dan tidak ke yang sudah berhenti.</p>
              {templates.length === 0 ? <p className="mt-2 text-text-2">Belum ada template nomor 3 yang disetujui.</p> : null}
              {templates.map((t) => (
                <div key={t.name} className="mt-3 max-w-2xl">
                  <blockquote className="rounded-hm border border-rule p-3">{t.text}</blockquote>
                  {t.category === 'MARKETING' && !facts?.marketingOk ? (
                    <p className="type-caption mt-1 text-label">Template pemasaran: calon mitra ini belum setuju menerima pesan pemasaran.</p>
                  ) : (
                    <Act action={templateAction} hidden={{ id, requestId, nama: t.name }} className="mt-2 flex">
                      <Submit>Kirim {t.name}</Submit>
                    </Act>
                  )}
                </div>
              ))}
            </>
          )}
        </section>
      ) : null}
    </CrmFrame>
  );
}
