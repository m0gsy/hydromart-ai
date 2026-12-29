// The morning round of the seven agents that work by schedule and rules, with no model call. Three check the depots: they
// READ HD's read API as the AI web's own machine account and write only ops_flags. Four run the leads, the follow-ups, the
// bookings and the WhatsApp answers all day in code of their own: for them the round counts what was done yesterday, from the
// tables that hold it, and leaves one line in the work log. Each agent stands alone: one that fails is logged as failed and
// the others still run. An agent that already did its round today is skipped, so a second run is safe.
import type { Prisma, PrismaClient } from '@/generated/prisma/client';
import { mondayOf } from '@/lib/crm/queries';
import { leadFormEntityId } from '@/lib/leads/config';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { isSwitchedOff } from '@/lib/llm-guard';
import type { Reader } from '@/lib/read/client';
import { addDays, wibDate } from '@/lib/read/format';
import { waConfig } from '@/lib/wa/config';
import { bookingEntity } from '@/lib/wa/sales/booking';

import { offReason, WORKFLOW_AGENTS } from '../feature';
import { machineReader } from '../machine';
import { queueAgentNotice } from '../notice';
import { logWork } from '../spend';
import { isAgentStopped } from '../stopped';
import { attendanceRule, followUpRules, holdRules, permitRules, stockRules, visitRules, waterRules, type OpsAgent, type OpsFound, type Row } from './rules';

type Env = Record<string, string | undefined>;
type Read = Pick<Reader, 'answer'>;

const READ = '/dashboard/api/v1/ai/read';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** From this day of the month HD answers the attendance of the month before (records entered late are in by then). */
const ATTENDANCE_FROM_DAY = 8;

/** One metric's value. Anything but a real answer throws: "belum ada" is also what HD says when a source of its own is down. */
function valueIn(o: Awaited<ReturnType<Read['answer']>>, metric: string): unknown {
  // A `cached` answer is an old one: the round is about this morning, so it counts as not read.
  if (o.kind !== 'ok' || o.data.status !== 'ok') throw new Error(`${metric} could not be read (${o.kind === 'ok' ? o.data.status : o.kind})`);
  return o.data.value;
}

async function rowsOf(reader: Read, group: string, params: { metric: string } & Record<string, string>): Promise<Row[]> {
  const v = valueIn(await reader.answer(`${READ}/${group}`, params), params.metric);
  const rows = typeof v === 'object' && v !== null ? (v as Record<string, unknown>).byDepot : null;
  if (!Array.isArray(rows)) throw new Error(`${params.metric} has no rows per depot`);
  return rows.map((r: unknown) => {
    const row = (typeof r === 'object' && r !== null ? r : {}) as Record<string, unknown>;
    if (typeof row.depotId !== 'string' || !UUID.test(row.depotId)) throw new Error(`${params.metric} has a row without a depot`);
    return { ...row, depotId: row.depotId.toLowerCase() };
  });
}

/** What each of the three finds this morning. */
const FIND: Record<OpsAgent, (reader: Read, today: string) => Promise<OpsFound[]>> = {
  'stok-depot': async (reader, today) => stockRules(await rowsOf(reader, 'stock', { metric: 'S-01' }), mondayOf(today)),
  kepatuhan: async (reader, today) => [
    ...waterRules(await rowsOf(reader, 'stock', { metric: 'Q-01' }), today),
    ...holdRules(await rowsOf(reader, 'stock', { metric: 'Q-02' }), today),
    ...permitRules(await rowsOf(reader, 'stock', { metric: 'Q-03' }), today),
  ],
  'sdm-ops': async (reader, today) => {
    const month = today.slice(0, 7);
    const found = [
      ...visitRules(await rowsOf(reader, 'visits', { metric: 'V-02', split: 'depot' }), month),
      ...followUpRules(await rowsOf(reader, 'visits', { metric: 'V-03', split: 'depot' }), mondayOf(today)),
    ];
    if (Number(today.slice(8)) < ATTENDANCE_FROM_DAY) return found;
    const lastDay = addDays(`${month}-01`, -1);
    const attendance = await reader.answer(`${READ}/hr`, { metric: 'H-02', period: 'month', date: lastDay });
    // Held back or not there yet says nothing about the depots, and tomorrow's round asks again: the visits are still reported.
    if (attendance.kind === 'ok' && attendance.data.status !== 'ok') return found;
    return [...found, ...attendanceRule(valueIn(attendance, 'H-02'), lastDay.slice(0, 7))];
  },
};

const SCAN_KIND: Record<OpsAgent, string> = { 'stok-depot': 'STOCK_SCAN', kepatuhan: 'COMPLIANCE_SCAN', 'sdm-ops': 'OPERATIONS_SCAN' };

type Line = { kind: string; work: () => Promise<string> };
type Span = { gte: Date; lt: Date };
const wibDay = (day: string): Span => ({ gte: new Date(`${day}T00:00:00+07:00`), lt: new Date(`${addDays(day, 1)}T00:00:00+07:00`) });

/** The count of one legal entity's rows. No entity configured is a mistake in the setup, not a zero. */
async function counted(db: PrismaClient, entity: string | null, work: (tx: Prisma.TransactionClient) => Promise<string>): Promise<string> {
  if (!entity) throw new Error('no legal entity is configured for this agent');
  return withLegalEntities(db, [entity], work);
}

const waEntity = (env: Env, line: 'CS' | 'SALES'): string | null => {
  const cfg = waConfig(env, line);
  return cfg.ready ? cfg.legalEntityId : null;
};

/** The kind and the work of every agent of the round. The four last count yesterday from the tables that hold the work. */
function lines(db: PrismaClient, reader: () => Promise<Read>, today: string, env: Env): Record<string, Line> {
  const yesterday = wibDay(addDays(today, -1));
  const scan = (id: OpsAgent): Line => ({
    kind: SCAN_KIND[id],
    work: async () => {
      const found = await FIND[id](await reader(), today);
      const { count } = found.length > 0 ? await db.opsFlag.createMany({ data: found.map((f) => ({ ...f, agentId: id })), skipDuplicates: true }) : { count: 0 };
      if (count > 0) {
        const agent = await db.agent.findUniqueOrThrow({ where: { id } });
        await queueAgentNotice(db, { kind: 'FLAG', agentId: id, agentName: agent.name, bossRole: agent.bossRole, key: `flag:${id}:${today}` });
      }
      return `flags=${count}`;
    },
  });
  return {
    'stok-depot': scan('stok-depot'),
    kepatuhan: scan('kepatuhan'),
    'sdm-ops': scan('sdm-ops'),
    'penerima-lead': {
      kind: 'LEADS_DAY',
      work: () => counted(db, leadFormEntityId(env) ?? waEntity(env, 'SALES'), async (tx) => `new=${await tx.prospect.count({ where: { createdAt: yesterday, source: { in: ['FORM_WARALABA', 'LEAD_ADS', 'WA_NUMBER_3'] } } })}`),
    },
    'tindak-lanjut': {
      kind: 'FOLLOW_UPS_DAY',
      work: () => counted(db, waEntity(env, 'SALES'), async (tx) => `sent=${await tx.waMessage.count({ where: { direction: 'OUT', sequence: { not: null }, sentAt: yesterday } })}`),
    },
    penjadwal: {
      kind: 'BOOKINGS_DAY',
      work: () =>
        counted(db, bookingEntity(env), async (tx) => {
          const booked = await tx.salesBooking.count({ where: { createdAt: yesterday } });
          return `booked=${booked} today=${await tx.salesBooking.count({ where: { state: 'CONFIRMED', slot: { is: { startsAt: wibDay(today) } } } })}`;
        }),
    },
    'layanan-pelanggan': {
      kind: 'ANSWERS_DAY',
      work: () => counted(db, waEntity(env, 'CS'), async (tx) => `replies=${await tx.waMessage.count({ where: { direction: 'OUT', sender: 'BOT', sentAt: yesterday } })}`),
    },
  };
}

export type RoundResult = { done: string[]; skipped: Record<string, 'off' | 'stopped' | 'done'>; failed: string[] };

export async function morningRound(db: PrismaClient, now: Date = new Date(), env: Env = process.env, readerOf: () => Promise<Read | null> = () => machineReader(env)): Promise<RoundResult> {
  const today = wibDate(now);
  const out: RoundResult = { done: [], skipped: {}, failed: [] };
  const reader = async (): Promise<Read> => {
    const r = await readerOf();
    if (!r) throw new Error('the AI web got no token for the read API');
    return r;
  };
  for (const [id, { kind, work }] of Object.entries(lines(db, reader, today, env))) {
    try {
      if (offReason(id, env)) out.skipped[id] = 'off';
      // The switch `all` is about model calls: it stops a scan like every other scheduled agent, not the ones that serve people all day.
      else if (await (WORKFLOW_AGENTS.has(id) ? isAgentStopped(db, id) : isSwitchedOff(db, `agent:${id}`))) out.skipped[id] = 'stopped';
      else if ((await db.agentWorkLog.count({ where: { agentId: id, kind, outcome: 'DONE', at: { gte: wibDay(today).gte } } })) > 0) out.skipped[id] = 'done';
      else {
        await logWork(db, { agentId: id, kind, summary: await work(), outcome: 'DONE' });
        out.done.push(id);
      }
    } catch (error) {
      console.error(`ai agent scan: ${id}: ${(error as Error).message}`);
      out.failed.push(id);
      await logWork(db, { agentId: id, kind, summary: '', outcome: 'FAILED' }).catch(() => undefined);
    }
  }
  return out;
}
