// AI-AK6a1: the notes HQ pins on the Ringkasan omzet chart (ChartNote). Writers are those who hold Tim AI read at
// HYDROMART (teamAccess, asked again on every write): the HQ roles that see the whole Ringkasan. The text goes through the
// house rules (src/lib/agents/text.ts) and the personal-data test (src/lib/area/pii-guard.ts); every write and delete is a
// line of the work log (ids and counts only), in the same transaction.
import type { PrismaClient } from '@/generated/prisma/client';
import { breaksHouseRules } from '@/lib/agents/text';
import { logWork } from '@/lib/agents/spend';
import { looksPersonal } from '@/lib/area/pii-guard';

export const NOTE_KINDS = ['ACARA', 'GANGGUAN', 'PROMO', 'LAINNYA'] as const;
export type NoteKind = (typeof NOTE_KINDS)[number];
export const KIND_TEXT: Record<NoteKind, string> = { ACARA: 'Acara', GANGGUAN: 'Gangguan', PROMO: 'Promo', LAINNYA: 'Lainnya' };
export const MAX_NOTE = 140;

export type Note = { id: string; date: string; depotId: string | null; kind: NoteKind; text: string; createdBy: string; createdAt: Date };
export type Result = { ok: true; done: 'NOTE_ADDED' | 'NOTE_DELETED' } | { ok: false; error: 'BAD_DATE' | 'BAD_KIND' | 'BAD_DEPOT' | 'OUT_OF_SCOPE' | 'BAD_TEXT' | 'PERSONAL' | 'NOT_FOUND' };

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// An honorific followed by a word reads as a person's name, whatever the case ("pak budi", "Bu Siti"), unless the word is
// a title or a function word ("bu lurah", "ibu dan anak").
const NAME = /\b(?:bpk|bapak|ibu|pak|bu|sdr|sdri|mas|mbak|kak)\.?\s+(\p{L}+)/giu;
const NOT_A_NAME = new Set(['lurah', 'camat', 'rt', 'rw', 'kades', 'bupati', 'wali', 'gubernur', 'dan', 'yang', 'di', 'ke', 'dari', 'untuk']);
const isDay = (s: string) => DAY.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

export const hasPersonalData = (text: string): boolean => looksPersonal(text) || [...text.matchAll(NAME)].some((m) => !NOT_A_NAME.has((m[1] as string).toLowerCase()));

/** A reader sees a note only when it is for the whole network or for a depot in their scope. */
export const visibleNotes = <T extends { depotId: string | null }>(notes: readonly T[], scope: ReadonlySet<string>): T[] => notes.filter((n) => n.depotId === null || scope.has(n.depotId));

export async function addNote(
  db: PrismaClient,
  who: { sub: string; role: string },
  input: { date: string; depotId: string | null; kind: string; text: string },
  /** The depots the writer may read; a note for any other depot is refused. */
  scope: ReadonlySet<string>,
): Promise<Result> {
  const text = input.text.trim();
  if (!isDay(input.date)) return { ok: false, error: 'BAD_DATE' };
  if (!(NOTE_KINDS as readonly string[]).includes(input.kind)) return { ok: false, error: 'BAD_KIND' };
  if (input.depotId !== null && !UUID.test(input.depotId)) return { ok: false, error: 'BAD_DEPOT' };
  if (input.depotId !== null && !scope.has(input.depotId)) return { ok: false, error: 'OUT_OF_SCOPE' };
  if (text.length < 1 || text.length > MAX_NOTE || breaksHouseRules(text)) return { ok: false, error: 'BAD_TEXT' };
  if (hasPersonalData(text)) return { ok: false, error: 'PERSONAL' };
  await db.$transaction(async (tx) => {
    const row = await tx.chartNote.create({ data: { date: input.date, depotId: input.depotId, kind: input.kind as NoteKind, text, createdBy: who.sub } });
    await logWork(tx, { agentId: 'ringkasan', kind: 'CHART_NOTE_ADDED', summary: `by=${who.role} note=${row.id} kind=${input.kind} date=${input.date}`, outcome: 'DONE' });
  });
  return { ok: true, done: 'NOTE_ADDED' };
}

/** A person deletes only their own note. */
export async function deleteNote(db: PrismaClient, who: { sub: string; role: string }, id: string): Promise<Result> {
  if (!UUID.test(id)) return { ok: false, error: 'NOT_FOUND' };
  const gone = await db.$transaction(async (tx) => {
    const { count } = await tx.chartNote.deleteMany({ where: { id, createdBy: who.sub } });
    if (count === 1) await logWork(tx, { agentId: 'ringkasan', kind: 'CHART_NOTE_DELETED', summary: `by=${who.role} note=${id}`, outcome: 'DONE' });
    return count === 1;
  });
  return gone ? { ok: true, done: 'NOTE_DELETED' } : { ok: false, error: 'NOT_FOUND' };
}

/** Newest first. `month` = YYYY-MM keeps that month's days only. */
export async function listNotes(db: PrismaClient, opts: { month?: string; take?: number } = {}): Promise<Note[]> {
  return db.chartNote.findMany({
    where: opts.month ? { date: { gte: `${opts.month}-01`, lte: `${opts.month}-31` } } : {},
    orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
    take: opts.take ?? 200,
  });
}

/** The notes of a range of days (the chart's month, and the days around it). */
export const notesBetween = (db: PrismaClient, from: string, to: string): Promise<Note[]> =>
  db.chartNote.findMany({ where: { date: { gte: from, lte: to } }, orderBy: [{ date: 'asc' }, { createdAt: 'asc' }] });
