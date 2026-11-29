// AI-25c: the pure rules of the billing reminders (no clock, no database), so they are tested on their own.
import { addDays } from '@/lib/read/format';

export type InvoiceKind = 'BEFORE3' | 'DUE' | 'LATE3' | 'LATE7';
/** The WIB day offsets from the due day: D-3, D, D+3, D+7. Four at most, then a person takes over. */
const OFFSETS: Record<InvoiceKind, number> = { BEFORE3: -3, DUE: 0, LATE3: 3, LATE7: 7 };
export const INVOICE_KINDS = Object.keys(OFFSETS) as InvoiceKind[];
/** A kind still runs this many days after its own day (a Sunday, or a day the run was down); older is MISSED, never a burst. */
export const CATCH_UP_DAYS = 2;

/** AI-25d: a partner bill (HD-23) is reminded D-3, D+1 and D+7 of its due day. */
export type BillKind = 'BEFORE3' | 'LATE1' | 'LATE7';
const BILL_OFFSETS: Record<BillKind, number> = { BEFORE3: -3, LATE1: 1, LATE7: 7 };
export const BILL_KIND_TEXT: Record<BillKind, string> = { BEFORE3: 'H-3', LATE1: 'H+1', LATE7: 'H+7' };

export type Planned = { kind: InvoiceKind | BillKind; day: string; /** Too late to send: only a MISSED row is written. */ missed: boolean };

export const isSunday = (day: string): boolean => new Date(`${day}T00:00:00Z`).getUTCDay() === 0;

/**
 * What `today` (a WIB day) owes for an invoice due on `dueOn`: every kind whose day has come (today >= day), live when its day is
 * within the catch-up window (day >= today - 2), else missed. Nothing on a Sunday. Kinds before `issueDay` are not owed: nobody is
 * reminded of an invoice that did not exist yet.
 */
export function planKinds(dueOn: string, today: string, issueDay = ''): Planned[] {
  return plan(OFFSETS, dueOn, today, issueDay);
}

/** The same rules for a partner bill: D-3, D+1, D+7, three at most. */
export const planBillKinds = (dueOn: string, today: string): Planned[] => plan(BILL_OFFSETS, dueOn, today, '');

function plan(offsets: Record<string, number>, dueOn: string, today: string, issueDay: string): Planned[] {
  if (isSunday(today)) return [];
  const out: Planned[] = [];
  for (const [kind, offset] of Object.entries(offsets)) {
    const day = addDays(dueOn, offset);
    if (today < day) continue;
    out.push({ kind: kind as Planned['kind'], day, missed: day < issueDay || day < addDays(today, -CATCH_UP_DAYS) });
  }
  return out;
}

export type Reason = 'NO_CONSENT' | 'STOPPED' | 'PAID' | 'VOID' | 'MISSED' | 'QUIET' | 'GATE' | 'NO_CONTACT' | 'OFF';

/** The code of a gate stop (gate.ts `StopReason`) as a reminder reason. */
export function reasonOfStop(stop: string): Reason {
  if (stop === 'NO_CONSENT' || stop === 'CONSENT_WITHDRAWN') return 'NO_CONSENT';
  if (stop === 'STOP' || stop === 'CLOSED') return 'STOPPED';
  return 'GATE';
}

export type ReminderFlag = 'MANUAL' | 'CONTACT';
/**
 * What Finance sees next to an issued invoice, from its reminder rows: "Hubungi manual" when no one could be written to (no
 * consented number, no chat, withdrawn), "Perlu ditindak manual" when all four kinds have had their turn and it is still unpaid.
 */
export function flagsOf(status: string, rows: readonly { kind: string; reason: string | null; status?: string }[]): ReminderFlag[] {
  if (status !== 'ISSUED') return [];
  const flags: ReminderFlag[] = [];
  if (rows.some((r) => r.reason === 'NO_CONTACT' || r.reason === 'NO_CONSENT')) flags.push('CONTACT');
  // A FAILED row is permanent (the unique index blocks a retry), so a person must see it.
  if (rows.some((r) => r.kind === 'LATE7' || r.status === 'FAILED')) flags.push('MANUAL');
  return flags;
}

export const FLAG_TEXT: Record<ReminderFlag, string> = { CONTACT: 'Hubungi manual', MANUAL: 'Perlu ditindak manual' };
