'use server';

// SA-6: the writes of the Sales slots page. A 404 while booking is off, the session, the person's CRM access asked AGAIN (a form posted
// after a grant was taken back must not work), `full` only, and the booking entity must be one of the person's. The person is the
// session's, never a field of the form; slots and bookings are the person's own. What happened travels back as a fixed code.
import { notFound, redirect } from 'next/navigation';

import { requireSession } from '@/lib/auth/session';
import { crmAccess } from '@/lib/crm/access';
import { prisma } from '@/lib/db';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { isUuid } from '@/lib/read/format';
import { bookingEntity, bookingOn, cancelBooking, cancelSlot, createSlots } from '@/lib/wa/sales/booking';

const PATH = '/calon-mitra/jadwal';
const text = (form: FormData, key: string) => {
  const v = form.get(key);
  return typeof v === 'string' ? v.trim() : '';
};

async function act(run: (c: { entity: string; me: string }) => Promise<string>): Promise<never> {
  const entity = bookingEntity();
  if (!bookingOn() || !entity) notFound();
  const session = await requireSession(PATH);
  const access = await crmAccess(session.token);
  if (access.kind !== 'full' || !access.legalEntities.some((e) => e.id === entity)) redirect(`${PATH}?e=NOT_ALLOWED`);
  const result = await run({ entity, me: session.sub });
  redirect(`${PATH}?${result}`);
}

export async function addSlotsAction(form: FormData) {
  await act(async ({ entity, me }) => {
    const r = await createSlots(prisma, entity, { accountId: me, date: text(form, 'tanggal'), from: text(form, 'dari'), to: text(form, 'sampai'), now: new Date() });
    return r.ok ? `ok=ADDED&n=${r.created}` : `e=${r.error}`;
  });
}

export async function cancelSlotAction(form: FormData) {
  await act(async ({ entity, me }) => ((await cancelSlot(prisma, entity, text(form, 'id'), me)) ? 'ok=SLOT_CANCELLED' : 'e=NOT_FOUND'));
}

/** Sales cancels a booking of their own slot; the slot is offered again and the follow-up row is closed. */
export async function cancelBookingAction(form: FormData) {
  await act(async ({ entity, me }) => {
    const id = text(form, 'id');
    if (!isUuid(id)) return 'e=NOT_FOUND';
    const own = await withLegalEntities(prisma, [entity], (tx) => tx.salesBooking.findFirst({ where: { id, state: 'CONFIRMED', slot: { is: { accountId: me } } }, select: { id: true } }));
    if (!own) return 'e=NOT_FOUND';
    const r = await cancelBooking({ db: prisma, entity, actor: me, now: new Date() }, { bookingId: id }, 'SALES');
    return r.ok ? 'ok=BOOKING_CANCELLED' : 'e=NOT_FOUND';
  });
}
