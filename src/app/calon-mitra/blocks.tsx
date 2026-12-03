// AK-4c: the live blocks of the Calon mitra board. Each is a server component that reads for itself (inside its own
// Suspense, see page.tsx), builds a view model (lib/crm/board.ts) and hands it to the presentational view. A read that
// fails is that block's own state: never a crash, and never a 0 that was not read.
import { cache } from 'react';

import { CardState, Counters, Sentence, type Counter } from '../ringkasan/views';
import { Link } from '@/components/ui';
import type { DataStatus } from '@/components/data-state';
import { prisma } from '@/lib/db';
import { boardHref, buildCard, headSentence, readBoard, readHead, readLost, readOnTime, readPics, readQueue, readSources } from '@/lib/crm/board';
import { teamAccess } from '@/lib/agents/access';
import { readPeluang } from '@/lib/area/peluang';
import { HQ_DEPOTS } from '@/lib/read/hd-link';
import { readerFor, Run } from '@/lib/read/load';
import type { Session } from '@/lib/auth/session';
import { LABEL, SOURCE, STAGE } from '@/lib/crm/labels';
import { countOpen, syncInvite } from '@/lib/crm/suggestion-service';
import { picName, type PicPerson } from '@/lib/crm/pics';
import type { ListFilter } from '@/lib/crm/queries';
import { dayMonth, wibDate } from '@/lib/read/format';

import { acceptSuggestionAction, changeStageAction, dismissSuggestionAction, takeFromQueueAction } from './actions';
import { BoardView, HeadView, LostView, OnTimeView, PeluangView, SourcesView } from './views';
import { CM } from './questions';
import { Pick, Submit } from './ui';

/** One read of the head per request: the sentence and the counters share it. */
const headOf = cache((idsKey: string, nowMs: number) => readHead(prisma, idsKey.split(','), new Date(nowMs)));

type Props = { ids: readonly string[]; now: Date };

const unread = (what: string): DataStatus => ({ state: 'empty', reason: `${what} belum bisa dibaca sekarang. Ini bukan nol. Muat ulang sebentar lagi.` });

/** Title, the sentence from the facts, the note and the add button. A failed read leaves the title and the note. */
export async function HeadBlock({ ids, now, canAdd }: Props & { canAdd: boolean }) {
  const head = await headOf(ids.join(','), now.getTime()).catch(() => null);
  return head ? <HeadView sentence={headSentence(head)} canAdd={canAdd} /> : (
    <>
      <HeadView sentence={null} canAdd={canAdd} />
      <Sentence sentence={null} status={unread('Ringkasan lead')} />
    </>
  );
}

/** "Lead baru bulan ini", "Lewat SLA" and "Saran AI menunggu". */
export async function CountersBlock({ ids, now }: Props) {
  const [head, waiting] = await Promise.all([headOf(ids.join(','), now.getTime()).catch(() => null), countOpen(prisma, ids).catch(() => null)]);
  const items: Counter[] = [
    { value: head?.newThisMonth ?? null, label: 'Lead baru bulan ini' },
    { value: head?.slaLate ?? null, label: 'Lewat SLA', warn: true },
    { value: waiting, label: 'Saran AI menunggu' },
  ];
  return <Counters items={items} />;
}

export async function SourcesBlock({ ids, now }: Props) {
  const s = await readSources(prisma, ids, now).catch(() => null);
  return s ? <SourcesView since={s.since} today={wibDate(now)} groups={s.groups} /> : <CardState title={CM.sources} status={unread('Sumber lead')} />;
}

export const writesInvites = (role: string) => HQ_DEPOTS.includes(role);

/** The gate /wilayah has (teamAccess, as openPasar does): market data and the AREA-5 potential go to those who pass it. */
export async function peluangAllowed(token: string): Promise<boolean> {
  return (await teamAccess(token).catch(() => null))?.kind === 'ok';
}

/** "Kecamatan mana yang paling berpeluang?". The page puts it only in front of a reader who passes peluangAllowed. Ranking also feeds rule 3 (syncInvite). */
export async function PeluangBlock({ ids, now, session }: Props & { session: Session }) {
  const run = new Run(readerFor(session).reader, now.getTime(), session.role, '/calon-mitra');
  const p = await readPeluang(prisma, ids, run, now).catch((e: unknown) => {
    console.error('calon-mitra: peluang read failed', e instanceof Error ? e.message : 'unknown');
    return undefined;
  });
  if (p === undefined) return <CardState title={CM.peluang} status={unread('Peluang kecamatan')} />;
  // A failed scope read (depots 0) withdraws nothing; with the scope read and no ranking (no dataset), open invitations are withdrawn.
  if (p.depots > 0 && writesInvites(session.role)) {
    const first = p.ranked[0];
    await syncInvite(prisma, ids, first ? { code: first.code, name: first.name } : null, now).catch((e: unknown) => console.error('calon-mitra: invitations not synced', e instanceof Error ? e.message : 'unknown'));
  }
  if (p.noDataset) return <CardState title={CM.peluang} status={{ state: 'empty', reason: 'Belum ada data pasar. Unggah dulu di Data pasar.' }} />;
  return <PeluangView p={p} />;
}

export async function OnTimeBlock({ ids, now }: Props) {
  const m = await readOnTime(prisma, ids, now).catch(() => null);
  return m ? <OnTimeView m={m} /> : <CardState title={CM.onTime} status={unread('Ketepatan kontak pertama')} />;
}

export async function BoardBlock({ ids, now, filter, people, me }: Props & { filter: ListFilter; people: PicPerson[]; me: string }) {
  const board = await readBoard(prisma, ids, filter).catch(() => null);
  if (!board) return <CardState title={CM.board} status={unread('Papan tahap')} />;
  const columns = board.columns.map((col) => ({
    stage: col.stage,
    count: col.count,
    cards: col.cards.map((r) => buildCard(r, { now, picName: (id) => picName(people, id, me), duplicate: board.duplicates.get(r.id) ?? null, suggestedPic: (id) => (people.some((p) => p.id === id.toLowerCase()) ? picName(people, id, me) : null) })),
  }));
  return <BoardView columns={columns} action={changeStageAction} take={takeFromQueueAction} next={boardHref(filter)} accept={acceptSuggestionAction} dismiss={dismissSuggestionAction} />;
}

export async function LostBlock({ ids, now }: Props) {
  const rows = await readLost(prisma, ids, now).catch(() => null);
  if (!rows) return <CardState title={CM.lost} status={unread('Daftar lead yang kalah')} />;
  return <LostView rows={rows.map((r) => ({ id: r.id, name: r.name, city: r.city, group: r.group, lostDay: r.lostAt ? dayMonth(wibDate(r.lostAt)) : '-', reason: r.reason }))} />;
}

/** The filters (Tahap, Sumber, Label, PIC, Cari) as one compact row above the board. */
export async function FiltersBlock({ ids, filter, people, me }: { ids: readonly string[]; filter: ListFilter; people: PicPerson[]; me: string }) {
  const [pics, queue] = await Promise.all([readPics(prisma, ids).catch(() => []), readQueue(prisma, ids).catch(() => 0)]);
  return (
    <form method="get" action="/calon-mitra" role="search" aria-label="Cari dan saring calon mitra" className="grid grid-cols-1 gap-3 rounded-hm bg-paper p-4 @min-[40rem]:grid-cols-3 @min-[64rem]:grid-cols-6 @min-[64rem]:p-5">
      <label className="flex flex-col gap-1 @min-[64rem]:col-span-2">
        <span className="type-label text-ink">Cari nama, kota, atau nomor WhatsApp</span>
        <input name="q" type="search" defaultValue={filter.q} maxLength={80} className="min-h-12 w-full rounded-hm border border-ink bg-surface px-3 text-ink" />
      </label>
      <Pick label="Tahap" name="stage" options={STAGE} defaultValue={filter.stage ?? ''} empty="Semua tahap" />
      <Pick label="Sumber" name="source" options={SOURCE} defaultValue={filter.source ?? ''} empty="Semua sumber" />
      <Pick label="Label" name="label" options={LABEL} defaultValue={filter.label ?? ''} empty="Semua label" />
      <Pick label="PIC" name="pic" options={Object.fromEntries(pics.map((p) => [p, picName(people, p, me)]))} defaultValue={filter.pic ?? ''} empty="Semua PIC" />
      <div className="flex items-end gap-3 @min-[64rem]:col-span-6">
        <Submit>Terapkan</Submit>
        <Link variant="action" href="/calon-mitra">
          Hapus saringan
        </Link>
        {queue > 0 || filter.antrean ? (
          <Link variant="action" href="/calon-mitra?antrean=1">
            Antrean formulir: {queue}
          </Link>
        ) : null}
      </div>
    </form>
  );
}
