import type { Metadata } from 'next';

import { Chip, Note } from '@/components/data-state';
import { WarningIcon } from '@/components/icons';
import { Link } from '@/components/ui';
import { prisma } from '@/lib/db';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { bookingEntity, bookingOn, clockOf, dateOf, MAX_AHEAD_DAYS } from '@/lib/wa/sales/booking';

import { Act, CrmFrame, one, openCrm, Pick, Submit, SubNav, blocked, Field } from '../ui';
import { addSlotsAction, cancelBookingAction, cancelSlotAction } from './actions';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Jadwal ngobrol dengan calon mitra' };

const ERROR: Record<string, string> = {
  NOT_ALLOWED: 'Peran Anda tidak boleh mengatur jadwal.',
  NOT_FOUND: 'Jadwal itu tidak ditemukan atau sudah berubah.',
  INVALID: 'Tanggal atau jam tidak valid.',
  SUNDAY: 'Hari Minggu tidak dipakai untuk jadwal.',
  HOURS: 'Jadwal hanya antara pukul 08.00 dan 20.00 WIB.',
  PAST: 'Semua jam itu kurang dari satu jam lagi atau sudah lewat.',
  TOO_FAR: `Jadwal paling jauh ${MAX_AHEAD_DAYS} hari ke depan.`,
  TOO_MANY: 'Paling banyak 16 jadwal (8 jam) sekali tambah.',
};
const DONE: Record<string, string> = { ADDED: 'Jadwal ditambahkan.', SLOT_CANCELLED: 'Jadwal dihapus.', BOOKING_CANCELLED: 'Pesanan dibatalkan; jadwalnya terbuka lagi.' };
const TIMES: Record<string, string> = Object.fromEntries(
  Array.from({ length: 25 }, (_, i) => {
    const m = 8 * 60 + i * 30;
    const t = `${String(Math.floor(m / 60)).padStart(2, '0')}:${m % 60 === 0 ? '00' : '30'}`;
    return [t, t.replace(':', '.')];
  }),
);
const STATE = { OPEN: { kind: 'empty', text: 'Kosong' }, BOOKED: { kind: 'complete', text: 'Dipesan' } } as const;

/** SA-6: Sales' own 30-minute slots and who booked them. The page is the calendar of the person (their upcoming slots, in WIB). */
export default async function SlotsPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const q = (await searchParams) ?? {};
  const { session, access } = await openCrm('/calon-mitra/jadwal');
  const entity = bookingEntity();
  const stop = blocked(access, false);
  const shut =
    !bookingOn() || !entity ? (
      <Note title="Penjadwalan belum dibuka." icon={<WarningIcon />} look="border-dashed border-ink">
        Fitur ini belum diaktifkan di server.
      </Note>
    ) : access.kind === 'full' && !access.legalEntities.some((e) => e.id === entity) ? (
      <Note title="Badan hukum penjadwalan tidak terbuka untuk Anda." icon={<WarningIcon />} look="border-dashed border-ink">
        Jadwal ada di badan hukum yang tidak termasuk izin Anda.
      </Note>
    ) : null;
  if (stop || shut || access.kind !== 'full' || !entity) {
    return (
      <CrmFrame access={access}>
        <SubNav access={access} current="jadwal" />
        <div className="mt-4">{stop ?? shut}</div>
      </CrmFrame>
    );
  }
  const now = new Date();
  const slots = await withLegalEntities(prisma, [entity], (tx) =>
    tx.salesSlot.findMany({
      where: { accountId: session.sub, state: { not: 'CANCELLED' }, endsAt: { gt: now } },
      orderBy: { startsAt: 'asc' },
      take: 120,
      select: { id: true, startsAt: true, state: true, bookings: { where: { state: 'CONFIRMED' }, select: { id: true, channel: true, prospect: { select: { id: true, fullName: true } } } } },
    }),
  );
  const e = one(q.e);
  const ok = one(q.ok);
  return (
    <CrmFrame access={access}>
      <SubNav access={access} current="jadwal" />
      <h1 className="type-display mt-4">Jadwal ngobrol</h1>
      <p className="mt-2 max-w-2xl text-text-2">Slot 30 menit milik Anda. Calon mitra memilihnya lewat WhatsApp nomor 3 atau tautan; setiap pesanan masuk ke antrean tindak lanjut Anda. Semua jam WIB.</p>
      {e && Object.hasOwn(ERROR, e) ? (
        <p role="alert" className="mt-4 rounded-hm border border-attention-fill bg-attention-bg p-3 text-attention-text">
          {ERROR[e]}
        </p>
      ) : ok && Object.hasOwn(DONE, ok) ? (
        <p role="status" className="mt-4 rounded-hm border border-rule p-3">
          {DONE[ok]}
        </p>
      ) : null}

      <section className="mt-6 border-t border-ink pt-4" aria-label="Tambah jadwal">
        <h2 className="type-h2">Tambah jadwal</h2>
        <Act action={addSlotsAction} className="mt-3 flex flex-wrap items-end gap-4">
          <Field label="Tanggal" name="tanggal" type="date" required />
          <Pick label="Dari" name="dari" options={TIMES} defaultValue="09:00" />
          <Pick label="Sampai" name="sampai" options={TIMES} defaultValue="12:00" />
          <Submit>Tambah</Submit>
        </Act>
        <p className="type-caption mt-2 text-label">Senin sampai Sabtu, 08.00 sampai 20.00, kelipatan 30 menit. Paling cepat satu jam lagi, paling jauh {MAX_AHEAD_DAYS} hari.</p>
      </section>

      <section className="mt-6 border-t border-ink pt-4" aria-label="Jadwal Anda">
        <h2 className="type-h2">Jadwal Anda</h2>
        {slots.length === 0 ? (
          <p className="mt-2 text-text-2">Belum ada jadwal.</p>
        ) : (
          <ul className="mt-3 flex max-w-2xl flex-col gap-3">
            {slots.map((s) => {
              const b = s.bookings[0];
              const st = s.state === 'OPEN' ? STATE.OPEN : STATE.BOOKED;
              return (
                <li key={s.id} className="flex flex-wrap items-center gap-3 rounded-hm border border-rule p-3">
                  <span className="font-semibold">
                    {dateOf(s.startsAt)}, {clockOf(s.startsAt)} WIB
                  </span>
                  <Chip kind={st.kind}>{st.text}</Chip>
                  {b ? (
                    <>
                      <Link variant="action" href={`/calon-mitra/${b.prospect.id}`}>
                        {b.prospect.fullName}
                      </Link>
                      <span className="type-caption text-label">{b.channel === 'LINK' ? 'lewat tautan' : 'lewat WhatsApp'}</span>
                      <Act action={cancelBookingAction} hidden={{ id: b.id }} className="flex">
                        <Submit tone="secondary">Batalkan pesanan</Submit>
                      </Act>
                    </>
                  ) : (
                    <Act action={cancelSlotAction} hidden={{ id: s.id }} className="flex">
                      <Submit tone="secondary">Hapus</Submit>
                    </Act>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </CrmFrame>
  );
}
