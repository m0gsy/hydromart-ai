// AREA-4: the changes a person makes to the assumptions. Each takes the access hydromart-digital
// just gave (never the token's older claim), refuses what the rules refuse, and answers a code of
// labels.ts. A save is always a NEW version holding a full snapshot of every value, so any month's
// figures can be rebuilt from the version in force then; nothing is updated in place.
import type { PrismaClient } from '@/generated/prisma/client';
import type { TeamAccess } from '@/lib/agents/rules';
import { wibDate } from '@/lib/read/format';

import { defaultEntries, entryId, KEY_BY_NAME, isScopeOf, rampHolds, readValue, type Entry, type Source } from './assumptions';
import { parseCsv } from './csv';
import { fail, type Result } from './labels';
import { guardHeader, looksPersonal } from './pii-guard';
import { loadStored } from './read';
import type { Who } from './upload';

type Change = { key: string; scope: string; num: number | null; text: string | null };
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
export const FIRST_MONTH = '2026-01';

/** The month `by` months after a YYYY-MM month. */
export function addMonths(month: string, by: number): string {
  const [y = 0, m = 1] = month.split('-').map(Number);
  const i = y * 12 + (m - 1) + by;
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;
}

/** Whether a month is one a version may start from: not before 2026-01, not more than 24 months ahead of this WIB month. */
export const monthAllowed = (month: string, now: Date): boolean =>
  MONTH.test(month) && month >= FIRST_MONTH && month <= addMonths(wibDate(now).slice(0, 7), 24);

type Version = { month: string; note: string; fromSurvey: boolean; changes: Change[] };

async function commit(db: PrismaClient, who: Who, role: string, v: Version): Promise<Result> {
  return db.$transaction(
    async (tx): Promise<Result> => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('assumption-version'))`;
      const stored = await loadStored(tx, v.month);
      const merged = new Map<string, Entry>(defaultEntries().map((e) => [entryId(e.key, e.scope), e]));
      for (const e of stored.entries) merged.set(entryId(e.key, e.scope), e);
      const source: Source = v.fromSurvey ? 'SURVEY' : 'TYPED';
      let changed = 0;
      for (const c of v.changes) {
        const old = merged.get(entryId(c.key, c.scope));
        if (old && old.num === c.num && old.text === c.text) continue;
        changed += 1;
        merged.set(entryId(c.key, c.scope), { ...c, source });
      }
      if (changed === 0) return fail('NO_CHANGE');
      if (!rampHolds([...merged.values()])) return fail('BAD_RAMP');
      const last = await tx.assumptionVersion.aggregate({ _max: { number: true } });
      const number = (last._max.number ?? 0) + 1;
      const row = await tx.assumptionVersion.create({
        data: { number, effectiveFrom: v.month, note: v.note, fromSurvey: v.fromSurvey, createdBy: who.sub, createdByRole: role },
      });
      await tx.assumptionValue.createMany({
        data: [...merged.values()].map((e) => ({ versionId: row.id, key: e.key, scope: e.scope, num: e.num, text: e.text, source: e.source })),
      });
      return { ok: true, done: 'VERSION_SAVED', detail: { nomor: number, bulan: v.month } };
    },
    { timeout: 60_000, maxWait: 10_000 },
  );
}

export type SaveInput = {
  effectiveFrom: string;
  note: string;
  fromSurvey: boolean;
  /** The posted fields: `v:<key>|<scope>` for a number, `t:<key>|<scope>` for a text. A blank value leaves that one as it is. */
  posted: Record<string, string>;
};

/** What a posted field name stands for, or null when it is not one of ours. */
function fieldOf(name: string): { key: string; scope: string } | null {
  if (!/^[vt]:/.test(name)) return null;
  const [key = '', scope = ''] = name.slice(2).split('|');
  return { key, scope };
}

export async function saveAssumptions(db: PrismaClient, who: Who, access: TeamAccess, input: SaveInput, now = new Date()): Promise<Result> {
  if (!access.manage) return fail('NOT_ALLOWED');
  if (!monthAllowed(input.effectiveFrom, now)) return fail('BAD_MONTH');
  const note = input.note.trim();
  if (note.length < 1 || note.length > 300) return fail('NOTE_REQUIRED');
  const changes: Change[] = [];
  for (const [name, raw] of Object.entries(input.posted)) {
    const f = fieldOf(name);
    if (!f) continue;
    // Households come only from the BPS import, which is SUPER_ADMIN's.
    if (f.key === 'households' && access.role !== 'SUPER_ADMIN') return fail('NOT_ALLOWED');
    const def = KEY_BY_NAME.get(f.key);
    if (!def || !isScopeOf(f.key, f.scope)) return fail('BAD_ASSUMPTION', { key: f.key });
    if (raw.trim() === '') continue;
    const v = readValue(def, raw);
    if (v === 'range') return fail('BAD_ASSUMPTION', { key: f.key });
    changes.push({ key: f.key, scope: f.scope, ...v });
  }
  return commit(db, who, access.role, { month: input.effectiveFrom, note, fromSurvey: input.fromSurvey, changes });
}

export const MAX_HOUSEHOLD_ROWS = 1000;
export const HOUSEHOLD_BYTES = 1024 * 1024;

/** BPS households per kecamatan (`kecamatanCode,households`), as a new version from this month. SUPER_ADMIN only (owner, 27 Nov 2026). */
export async function importHouseholds(db: PrismaClient, who: Who, access: TeamAccess, text: string, now = new Date()): Promise<Result> {
  if (!access.manage || access.role !== 'SUPER_ADMIN') return fail('NOT_ALLOWED');
  const csv = parseCsv(text);
  const pii = guardHeader(csv.headers);
  if (pii) return fail(pii.error, { kolom: pii.kolom });
  const wrong = (n: number) => fail('BAD_HOUSEHOLDS', { n });
  if (csv.headers.length !== 2 || csv.headers[0] !== 'kecamatanCode' || csv.headers[1] !== 'households') return wrong(1);
  if (csv.rows.length < 1 || csv.rows.length > MAX_HOUSEHOLD_ROWS) return wrong(1);
  const seen = new Set<string>();
  const changes: Change[] = [];
  for (let i = 0; i < csv.rows.length; i += 1) {
    const [code = '', raw = ''] = csv.rows[i] as string[];
    const n = i + 2;
    if ((csv.rows[i] as string[]).some((c) => looksPersonal(c))) return fail('PII_VALUE', { n, kolom: 'households' });
    const households = /^\d{1,7}$/.test(raw) ? Number(raw) : 0;
    if (!/^\d{7}$/.test(code) || households < 1 || households > 2_000_000 || seen.has(code)) return wrong(n);
    seen.add(code);
    changes.push({ key: 'households', scope: `kec:${code}`, num: households, text: null });
  }
  return commit(db, who, access.role, { month: wibDate(now).slice(0, 7), note: 'Impor rumah tangga BPS', fromSurvey: false, changes });
}
