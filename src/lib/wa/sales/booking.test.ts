import { describe, expect, it } from 'vitest';
import { interactiveError } from '../meta';
import { fillWhen, SALES_COPY as C } from './copy';
import { bookingEntity, bookingIntent, bookingLink, bookingOn, checkLink, reminderDue, scheduleOffer, clockOf, dateOf, signLink, slotTimes } from './booking';

const wib = (s: string) => new Date(`${s.replace(' ', 'T')}:00+07:00`);
const SECRET = 'k'.repeat(40);
const P = '00000000-0000-4000-8000-0000000000a1';
// 2026-12-02 is a Wednesday, 2026-12-05 a Saturday, 2026-12-06 a Sunday, 2026-12-07 a Monday.
const NOW = wib('2026-12-02 10:00');

describe('the switch', () => {
  it('needs SALES_BOOKING_ENABLED and a secret of 32+ characters', () => {
    expect(bookingOn({})).toBe(false);
    expect(bookingOn({ SALES_BOOKING_SECRET: SECRET })).toBe(false);
    expect(bookingOn({ SALES_BOOKING_ENABLED: 'true' })).toBe(false);
    expect(bookingOn({ SALES_BOOKING_ENABLED: 'true', SALES_BOOKING_SECRET: 'short' })).toBe(false);
    expect(bookingOn({ SALES_BOOKING_ENABLED: 'true', SALES_BOOKING_SECRET: SECRET })).toBe(true);
  });
  it('lives in number 3 entity, else the lead form one, and only a uuid', () => {
    expect(bookingEntity({ WA3_LEGAL_ENTITY_ID: P })).toBe(P);
    expect(bookingEntity({ LEAD_FORM_LEGAL_ENTITY_ID: P })).toBe(P);
    expect(bookingEntity({ WA3_LEGAL_ENTITY_ID: 'nope' })).toBeNull();
    expect(bookingEntity({})).toBeNull();
  });
});

describe('the signed link', () => {
  const at = Date.parse('2026-12-02T03:00:00Z');
  it('is bound to one prospect and valid for 7 days', () => {
    const t = signLink(SECRET, P, at);
    expect(checkLink(SECRET, t, at)).toBe(P);
    expect(checkLink(SECRET, t, at + 7 * 86_400_000 - 1)).toBe(P);
    expect(checkLink(SECRET, t, at + 7 * 86_400_000)).toBeNull();
  });
  it('refuses a tampered, foreign or malformed token the same way', () => {
    const t = signLink(SECRET, P, at);
    const [id, exp, mac] = t.split('.');
    expect(checkLink(SECRET, `${id!.replace('a1', 'a2')}.${exp}.${mac}`, at)).toBeNull();
    expect(checkLink(SECRET, `${id}.${Number(exp) + 1}.${mac}`, at)).toBeNull();
    expect(checkLink('z'.repeat(40), t, at)).toBeNull();
    for (const bad of ['', 'x', `${t}.x`, `${id}.${exp}`, `${id}.abc.${mac}`, null, 7, 'a'.repeat(300)]) expect(checkLink(SECRET, bad, at)).toBeNull();
  });
  it('builds the page address from AI_WEB_URL and the secret, or nothing', () => {
    const link = bookingLink(P, { AI_WEB_URL: 'https://ai.example/', SALES_BOOKING_SECRET: SECRET }, at)!;
    expect(link.startsWith('https://ai.example/jadwal/')).toBe(true);
    expect(checkLink(SECRET, link.split('/jadwal/')[1], at)).toBe(P);
    expect(bookingLink(P, { SALES_BOOKING_SECRET: SECRET })).toBeNull();
    expect(bookingLink(P, { AI_WEB_URL: 'https://ai.example' })).toBeNull();
  });
});

describe('slotTimes: 30-minute slots in WIB', () => {
  it('cuts the range into half hours, as UTC instants of WIB times', () => {
    const r = slotTimes('2026-12-03', '09:00', '10:30', NOW);
    expect(r.ok && r.slots.map((s) => s.startsAt.toISOString())).toEqual(['2026-12-03T02:00:00.000Z', '2026-12-03T02:30:00.000Z', '2026-12-03T03:00:00.000Z']);
    expect(r.ok && r.slots[2]!.endsAt.toISOString()).toBe('2026-12-03T03:30:00.000Z');
  });
  it('keeps only slots at least an hour ahead; none left is PAST', () => {
    const r = slotTimes('2026-12-02', '10:00', '12:00', NOW);
    expect(r.ok && r.slots.map((s) => s.startsAt)).toEqual([wib('2026-12-02 11:00'), wib('2026-12-02 11:30')]);
    expect(slotTimes('2026-12-02', '09:00', '10:30', NOW)).toEqual({ ok: false, error: 'PAST' });
    expect(slotTimes('2026-12-01', '09:00', '10:00', NOW)).toEqual({ ok: false, error: 'PAST' });
  });
  it('refuses a Sunday, hours outside 08:00-20:00, off-grid minutes, a backwards range, a day that does not exist', () => {
    expect(slotTimes('2026-12-06', '09:00', '10:00', NOW)).toEqual({ ok: false, error: 'SUNDAY' });
    expect(slotTimes('2026-12-05', '07:30', '10:00', NOW)).toEqual({ ok: false, error: 'HOURS' });
    expect(slotTimes('2026-12-05', '19:00', '20:30', NOW)).toEqual({ ok: false, error: 'HOURS' });
    expect(slotTimes('2026-12-05', '09:15', '10:00', NOW)).toEqual({ ok: false, error: 'INVALID' });
    expect(slotTimes('2026-12-05', '10:00', '10:00', NOW)).toEqual({ ok: false, error: 'INVALID' });
    expect(slotTimes('2026-02-31', '10:00', '11:00', NOW)).toEqual({ ok: false, error: 'INVALID' });
    expect(slotTimes('nope', '10:00', '11:00', NOW)).toEqual({ ok: false, error: 'INVALID' });
  });
  it('allows a Saturday, caps one go at 16 slots and 60 days ahead', () => {
    expect(slotTimes('2026-12-05', '08:00', '16:00', NOW).ok).toBe(true); // 16 slots
    expect(slotTimes('2026-12-05', '08:00', '16:30', NOW)).toEqual({ ok: false, error: 'TOO_MANY' });
    expect(slotTimes('2027-01-30', '09:00', '10:00', NOW).ok).toBe(true); // 59 days ahead
    expect(slotTimes('2027-02-03', '09:00', '10:00', NOW)).toEqual({ ok: false, error: 'TOO_FAR' }); // 63 days ahead
  });
});

describe('reminderDue: the day before at 18:00, the hour before, never within 30 minutes of the booking', () => {
  const booked = wib('2026-12-02 10:00');
  it('day-before is 18:00 WIB of the previous day, a Sunday skipped back to Saturday', () => {
    expect(reminderDue('DAY', wib('2026-12-04 09:00'), booked)).toEqual(wib('2026-12-03 18:00'));
    expect(reminderDue('DAY', wib('2026-12-07 09:00'), booked)).toEqual(wib('2026-12-05 18:00')); // a Monday talk: Saturday evening
  });
  it('hour-before is one hour ahead of the start', () => expect(reminderDue('HOUR', wib('2026-12-04 09:00'), booked)).toEqual(wib('2026-12-04 08:00')));
  it('is skipped (null) when the booking came too late for it', () => {
    expect(reminderDue('DAY', wib('2026-12-03 09:00'), booked)).toEqual(wib('2026-12-02 18:00'));
    expect(reminderDue('DAY', wib('2026-12-03 09:00'), wib('2026-12-02 17:45'))).toBeNull(); // due 15 minutes after booking
    expect(reminderDue('HOUR', wib('2026-12-02 11:15'), booked)).toBeNull(); // due 10:15, 15 minutes after booking
    expect(reminderDue('HOUR', wib('2026-12-02 11:30'), booked)).toEqual(wib('2026-12-02 10:30'));
  });
});

describe('what a message means', () => {
  it('reads JADWAL and BATAL as a whole message, tolerant of case and punctuation', () => {
    expect(bookingIntent('jadwal', null)).toEqual({ type: 'LIST' });
    expect(bookingIntent(' Jadwal! ', null)).toEqual({ type: 'LIST' });
    expect(bookingIntent('BATAL', null)).toEqual({ type: 'CANCEL' });
    expect(bookingIntent('batal saja', null)).toBeNull();
    expect(bookingIntent('mau jadwal', null)).toBeNull();
    expect(bookingIntent(null, null)).toBeNull();
  });
  it('reads only our own button ids, and a slot id must be a uuid', () => {
    expect(bookingIntent(null, 'opt:sched')).toEqual({ type: 'LIST' });
    expect(bookingIntent(null, 'opt:more')).toEqual({ type: 'MORE' });
    expect(bookingIntent(null, `opt:slot:${P}`)).toEqual({ type: 'PICK', slotId: P });
    expect(bookingIntent(null, 'opt:slot:1; drop')).toBeNull();
    expect(bookingIntent(null, 'opt:go')).toBeNull();
    expect(bookingIntent('JADWAL', 'opt:go')).toBeNull(); // a tap is judged by its id, not by text
  });
});

describe('the booking words', () => {
  it('fit what Meta allows: the Jadwalkan message, the offer list with its longest date, a button of 20 and a row of 24', () => {
    const offer = scheduleOffer();
    expect(offer.kind === 'INTERACTIVE' && interactiveError(offer.interactive)).toBeNull();
    const longest = wib('2026-12-30 09:30'); // "Rabu 30 Des" is the longest day label
    const title = `${dateOf(longest)}, ${clockOf(longest)}`;
    const rows = [1, 2, 3].map((i) => ({ id: `opt:slot:${i}`, title })).concat([{ id: 'opt:more', title: C.bookMore }]);
    expect(interactiveError({ type: 'list', text: C.bookOffer, button: C.bookOfferButton, rows })).toBeNull();
  });
  it('fills date and time into the placeholders, leaves no digit in a text that has none, and says how to stop or cancel', () => {
    expect(fillWhen(C.bookConfirmed, 'Kamis 3 Des', '09.00')).toBe('Jadwal ngobrol dengan Sales sudah dikonfirmasi: Kamis 3 Des pukul 09.00 WIB. Balas BATAL jika perlu membatalkan.');
    expect(fillWhen(C.bookReminder, 'Kamis 3 Des', '09.00')).toContain('Balas BATAL');
    for (const t of [C.bookConfirmed, C.bookReminder, C.bookAlready]) expect(t.replace('{tanggal}', '').replace('{jam}', '')).not.toMatch(/[0-9]/);
  });
});
