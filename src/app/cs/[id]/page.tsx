import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { Chip } from '@/components/data-state';
import { Link } from '@/components/ui';
import { assistReady } from '@/lib/assist/switches';
import { prisma } from '@/lib/db';
import { dayMonth, wibClock, wibDate } from '@/lib/read/format';
import { waConfig } from '@/lib/wa/config';
import { CANNED } from '@/lib/wa/copy';
import { openThread, revealPhone, type Message } from '@/lib/wa/cs';
import { CLOSE_LABEL, CLOSE_REASONS, firstWord, maskPhone, REOPEN_DAYS, REPLY_MAX, showPhone, waitKind, waitText } from '@/lib/wa/cs-rules';
import { WA2_TEMPLATES } from '@/lib/wa/templates';
import { windowLeft } from '@/lib/wa/window';

import { Act, one, Pick, Submit } from '../../calon-mitra/ui';
import { AssistPanel, replyFill } from '../../asisten/draf-panel';
import { claimAction, closeAction, releaseAction, reopenAction, replyAction, takeOverAction, templateAction } from '../actions';
import { ReplyBox } from '../reply-box';
import { CsFrame, csGate, notReady, openCs, Result, StateChip } from '../ui';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Percakapan CS' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const at = (d: Date) => `${dayMonth(wibDate(d))}, ${wibClock(d)}`;
const TICK: Record<string, string> = { QUEUED: 'Antre', SENT: 'Terkirim', DELIVERED: 'Sampai', READ: 'Dibaca', FAILED: 'Gagal', CANCELLED: 'Dibatalkan', RECEIVED: '' };

function label(m: Message, name: string | null, holder: string | null, assigned: string | null): string {
  if (m.sender === 'CUSTOMER') return firstWord(name);
  if (m.sender === 'BOT') return 'Bot';
  if (m.sender === 'SYSTEM') return 'Sistem';
  return m.senderAccount && m.senderAccount === holder && assigned ? assigned : `CS ${m.senderAccount?.slice(0, 8) ?? ''}`.trim();
}

/** AI-11: one chat. The only screen that shows message text; the full number only after an audited reveal. */
/** An INTERACTIVE row: the bot's own menu, or (AI-1) the customer's order tap or shared pin; their ids are not for people to read. */
const interactiveLabel = (m: { direction: string; body: string | null }): string =>
  m.direction === 'OUT' ? '(menu pilihan dari bot)' : m.body === null ? '(isi sudah dihapus)' : m.body.startsWith('loc:') ? '(lokasi untuk pesanan)' : m.body.startsWith('ord:') ? '(tombol pesanan)' : '(pilihan dari tombol)';

export default async function CsThreadPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const q = (await searchParams) ?? {};
  const { access } = await openCs(`/cs/${id}`);
  const stop = csGate(access);
  if (stop || access.kind !== 'ok') {
    return (
      <CsFrame>
        <div className="mt-4">{stop}</div>
      </CsFrame>
    );
  }
  const cfg = waConfig();
  if (!cfg.ready) {
    return (
      <CsFrame>
        <div className="mt-4">{notReady(access.manage)}</div>
      </CsFrame>
    );
  }
  const deps = { db: prisma, cfg };
  const who = { id: access.accountId, name: access.name, reply: access.reply, manage: access.manage };
  const thread = await openThread(deps, who, id);
  if (!thread) notFound();
  const now = new Date();
  const left = windowLeft(thread.windowUntil, now);
  const revealed = one(q.nomor) === '1' && access.reply ? await revealPhone(deps, who, id) : null;
  const mine = thread.state === 'WITH_CS' && thread.assignedTo === access.accountId;
  const canReopen = thread.state === 'CLOSED' && thread.closedAt !== null && now.getTime() - thread.closedAt.getTime() <= REOPEN_DAYS * 86_400_000 && (access.reply || access.manage);
  const open = thread.state === 'WAITING_CS' || thread.state === 'WITH_CS';
  const template = WA2_TEMPLATES.cs_lanjutan;
  const requestId = crypto.randomUUID();
  const assistant = { audience: 'CS' as const, conversationId: id, entityId: cfg.legalEntityId, personId: access.accountId, name: firstWord(thread.profileName), q, path: `/cs/${id}` };
  const fill = mine && access.reply ? await replyFill(assistant) : undefined;

  return (
    <CsFrame>
      <p className="mt-4">
        <Link variant="action" href="/cs">
          Kembali ke antrean
        </Link>
      </p>
      <h1 className="type-display mt-2">
        {revealed ? showPhone(revealed) : maskPhone(thread.phone)} · {firstWord(thread.profileName)}
      </h1>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <StateChip state={thread.state} />
        {thread.waitMinutes !== null ? <Chip kind={waitKind(thread.waitMinutes)}>{waitText(thread.waitMinutes)}</Chip> : null}
        <Chip kind={left ? 'complete' : 'hold'}>{left ? `Jendela terbuka, sisa ${left}` : 'Jendela tertutup: hanya template'}</Chip>
        {thread.assignedName ? <span className="text-text-2">Dipegang {thread.assignedName}</span> : null}
        {access.reply && !revealed ? (
          <Link variant="action" href={`/cs/${id}?nomor=1`}>
            Tampilkan nomor
          </Link>
        ) : null}
      </div>
      <Result e={one(q.e)} ok={one(q.ok)} takenBy={thread.assignedName} />

      <section className="mt-6 border-t border-ink pt-4" aria-label="Percakapan">
        <h2 className="type-h2">Pesan</h2>
        {thread.messages.length === 0 ? (
          <p className="mt-2 text-text-2">Belum ada pesan.</p>
        ) : (
          <ol className="mt-3 flex max-w-2xl flex-col gap-3">
            {thread.messages.map((m) => (
              <li key={m.id} className={`rounded-hm border p-3 ${m.sender === 'BOT' ? 'border-rule bg-paper text-text-2' : m.direction === 'OUT' ? 'border-data' : 'border-ink'}`}>
                <p className="type-caption text-label">
                  {label(m, thread.profileName, thread.assignedTo, thread.assignedName)} · {at(m.createdAt)}
                  {m.direction === 'OUT' && TICK[m.status] ? ` · ${TICK[m.status]}${m.errorCode ? ` (${m.errorCode})` : ''}` : ''}
                </p>
                <p className="mt-1 whitespace-pre-wrap break-words">{m.kind === 'UNSUPPORTED' ? '(pesan bukan teks)' : m.kind === 'INTERACTIVE' ? interactiveLabel(m) : (m.body ?? '(isi sudah dihapus)')}</p>
              </li>
            ))}
          </ol>
        )}
      </section>

      <section className="mt-6 border-t border-ink pt-4" aria-label="Tindakan">
        <h2 className="type-h2">Tindakan</h2>
        <div className="mt-2 flex flex-wrap items-end gap-4">
          {open && access.reply && (thread.state === 'WAITING_CS' || thread.assignedTo === null) ? (
            <Act action={claimAction} hidden={{ id }} className="flex">
              <Submit>Ambil</Submit>
            </Act>
          ) : null}
          {mine || (thread.state === 'WITH_CS' && access.manage) ? (
            <Act action={releaseAction} hidden={{ id }} className="flex">
              <Submit tone="secondary">Lepas ke antrean</Submit>
            </Act>
          ) : null}
          {thread.state === 'WITH_CS' && !mine && access.manage && access.reply ? (
            <Act action={takeOverAction} hidden={{ id }} className="flex">
              <Submit>Ambil alih</Submit>
            </Act>
          ) : null}
          {open && (access.manage || ((mine || thread.assignedTo === null) && access.reply)) ? (
            <Act action={closeAction} hidden={{ id }} className="flex items-end gap-2">
              <Pick label="Alasan" name="alasan" options={CLOSE_LABEL} defaultValue={CLOSE_REASONS[0]} />
              <Submit tone="secondary">Selesai</Submit>
            </Act>
          ) : null}
          {canReopen ? (
            <Act action={reopenAction} hidden={{ id }} className="flex">
              <Submit>Buka lagi</Submit>
            </Act>
          ) : null}
        </div>
        {thread.state === 'CLOSED' && !canReopen ? <p className="mt-2 text-text-2">Percakapan ditutup lebih dari {REOPEN_DAYS} hari lalu. Pesan baru dari pelanggan membuka percakapan baru.</p> : null}
      </section>

      {access.reply && (mine || access.manage) && assistReady() ? <AssistPanel {...assistant} /> : null}

      {mine && access.reply ? (
        <section className="mt-6 border-t border-ink pt-4" aria-label="Balas">
          <h2 className="type-h2">Balas</h2>
          {left ? (
            <ReplyBox key={fill ?? ''} initial={fill} action={replyAction} id={id} requestId={requestId} canned={CANNED} max={REPLY_MAX} />
          ) : (
            <>
              <p className="mt-2 text-text-2">Jendela 24 jam sudah tertutup. Hanya template yang disetujui Meta yang boleh dikirim.</p>
              <blockquote className="mt-3 max-w-2xl rounded-hm border border-rule p-3">{template.text}</blockquote>
              <p className="type-caption mt-1 text-label">Template {`cs_lanjutan`}, tanpa parameter. Template tidak dikirim ke pelanggan yang sudah berhenti atau bila daftar STOP belum bisa dicek.</p>
              <Act action={templateAction} hidden={{ id, requestId }} className="mt-3 flex">
                <Submit>Kirim template lanjutan</Submit>
              </Act>
            </>
          )}
        </section>
      ) : null}
    </CsFrame>
  );
}
