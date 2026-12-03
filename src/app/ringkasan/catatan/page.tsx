import type { Metadata } from 'next';

import { Note } from '@/components/data-state';
import { LockIcon } from '@/components/icons';
import { Link } from '@/components/ui';
import { teamAccess } from '@/lib/agents/access';
import { requireSession } from '@/lib/auth/session';
import { prisma } from '@/lib/db';
import { dayLabel, wibDate } from '@/lib/read/format';
import { readerFor, Run, yesterdayOf } from '@/lib/read/load';
import { KIND_TEXT, listNotes, MAX_NOTE, NOTE_KINDS } from '@/lib/ringkasan/notes';

import { Frame } from '../../screens';
import { Act, Area, Field, one, Pick, Submit } from '../../calon-mitra/ui';
import { addNoteAction, deleteNoteAction } from './actions';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Catatan grafik' };

const MESSAGE: Record<string, string> = {
  NOTE_ADDED: 'Catatan ditambahkan.',
  NOTE_DELETED: 'Catatan dihapus.',
  NOT_ALLOWED: 'Peran Anda tidak boleh mengubah catatan.',
  BAD_DATE: 'Tanggalnya tidak benar.',
  BAD_KIND: 'Jenis catatan tidak dikenal.',
  BAD_DEPOT: 'Depot tidak dikenal.',
  BAD_TEXT: `Catatan harus 1 sampai ${MAX_NOTE} huruf, tanpa kata yang dilarang atau garis panjang.`,
  PERSONAL: 'Catatan tidak boleh memuat nomor telepon, alamat surel, tautan, atau nama orang.',
  NOT_FOUND: 'Catatan tidak ditemukan, atau bukan catatan Anda.',
};
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** AI-AK6a1: the notes pinned on the Ringkasan omzet chart. Anyone with Tim AI access reads and adds; each person deletes their own. */
export default async function CatatanPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const q = (await searchParams) ?? {};
  const session = await requireSession('/ringkasan/catatan');
  const access = await teamAccess(session.token);
  if (access.kind !== 'ok') {
    return (
      <Frame title="Ringkasan" showRole>
        <h1 className="type-display mt-4">Catatan grafik</h1>
        <div className="mt-4">
          <Note title={access.kind === 'none' ? 'Anda belum punya akses ke catatan grafik.' : 'Akses tidak bisa dibaca sekarang.'} icon={<LockIcon />} look="border-dashed border-ink">
            {access.kind === 'none' ? (
              <Link variant="action" arrow href="/minta-akses">
                Minta akses
              </Link>
            ) : (
              'Aplikasi Ops HYDROMART tidak menjawab. Muat ulang sebentar lagi.'
            )}
          </Note>
        </div>
      </Frame>
    );
  }
  const month = one(q.bulan) && MONTH.test(one(q.bulan) as string) ? (one(q.bulan) as string) : undefined;
  const notes = await listNotes(prisma, { month });
  // The depots to pick from: what this person may read. Without them a note is for the whole network.
  let depots: Record<string, string> = {};
  try {
    const { reader } = readerFor(session);
    const run = new Run(reader, Date.now(), session.role, '/ringkasan/catatan');
    depots = Object.fromEntries((await run.scope(yesterdayOf(run.now))).depots.map((d) => [d.depotId, d.name]));
  } catch {
    depots = {};
  }
  const e = one(q.e);
  const ok = one(q.ok);
  const said = (e && Object.hasOwn(MESSAGE, e) ? MESSAGE[e] : null) ?? (ok && Object.hasOwn(MESSAGE, ok) ? MESSAGE[ok] : null);
  const today = wibDate(Date.now());
  return (
    <Frame title="Ringkasan" showRole>
      <p className="mt-4">
        <Link variant="action" href="/">
          Ringkasan
        </Link>{' '}
        / Catatan grafik
      </p>
      <h1 className="type-display mt-2">Catatan grafik</h1>
      <p className="mt-2 max-w-3xl text-text-2">
        Catatan tampil di grafik omzet harian Ringkasan. Hanya catatan jenis Acara yang mengubah angka: pada kartu omzet, hari itu dihitung ulang tanpa lonjakan
        acaranya. Jangan menulis nomor telepon, nama orang, atau tautan.
      </p>
      {said ? (
        <p role={e ? 'alert' : 'status'} className={`mt-4 rounded-hm border p-3 ${e ? 'border-attention-fill bg-attention-bg text-attention-text' : 'border-rule'}`}>
          {said}
        </p>
      ) : null}
      <h2 className="type-h2 mt-8 border-t border-ink pt-4">Tambah catatan</h2>
      <Act action={addNoteAction}>
        <Field label="Tanggal" name="tanggal" type="date" required defaultValue={today} />
        <Pick label="Jenis" name="jenis" options={Object.fromEntries(NOTE_KINDS.map((k) => [k, KIND_TEXT[k]]))} />
        <Pick label="Depot" name="depot" options={depots} empty="Seluruh jaringan" />
        <Area label={`Catatan (paling banyak ${MAX_NOTE} huruf)`} name="isi" required maxLength={MAX_NOTE} />
        <Submit>Tambah catatan</Submit>
      </Act>
      <h2 className="type-h2 mt-8 border-t border-ink pt-4">Catatan</h2>
      <form method="get" className="mt-3 flex max-w-xl items-end gap-3">
        <Field label="Bulan" name="bulan" type="month" defaultValue={month} />
        <Submit tone="secondary">Tampilkan</Submit>
      </form>
      {notes.length === 0 ? (
        <p className="mt-4 text-text-2">Belum ada catatan{month ? ' di bulan ini' : ''}.</p>
      ) : (
        <ul className="mt-4 divide-y divide-rule">
          {notes.map((n) => (
            <li key={n.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="type-label text-label">
                  {dayLabel(n.date)} · {KIND_TEXT[n.kind]} · {n.depotId ? (depots[n.depotId] ?? 'Satu depot') : 'Seluruh jaringan'}
                </p>
                <p>{n.text}</p>
              </div>
              {n.createdBy === session.sub ? (
                <Act action={deleteNoteAction} hidden={{ id: n.id }} className="flex">
                  <Submit tone="secondary">Hapus</Submit>
                </Act>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </Frame>
  );
}
