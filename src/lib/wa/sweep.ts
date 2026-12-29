import type { PrismaClient } from '@/generated/prisma/client';
import { sendAlarm } from '@/lib/alarm';
import { n8nConfig } from '@/lib/events/config';
import { isAgentStopped } from '@/lib/agents/stopped';
import { AlarmThrottle } from '@/lib/n8n-failure';
import { processBacklog } from './inbound';
import { waConfig, type WaLine } from './config';
import { closeIdle } from './cs';
import { purgeDrafts } from './order-flow';
import { pullPeer, pushDue } from './optout-sync';
import { finishDue, purgeAbandoned } from './sales/inbound';
import { sweepSalesChats } from './sales/inbox';
import { bookingOn, purgeSlots, runReminders } from './sales/booking';
import { runSequences } from './sales/sequences';
import { sendDue } from './send';

/**
 * AI-10: number 2's housekeeping, called from the AI web's 30-second tick (src/lib/sweeps.ts).
 * A no-op before any query while WA2_ENABLED is blank or the key set is incomplete. Each job has
 * its own try/catch so one failing job does not stop the others, and a failure alarms with an
 * error name only (never a number or a text). The purge runs every 6 hours.
 *
 * SA-2: `waSweeper(db, now, 'SALES')` is number 3's (WA3_ENABLED): no STOP sync with number 1 (its
 * ledger is local), and in its place the unfinished hand-overs and the abandoned answer sets.
 */
const PURGE_EVERY_MS = 6 * 3_600_000;
// A broken database would fail every job every 30 seconds: one alarm per job per hour.
const alarms = new AlarmThrottle(60 * 60_000);

export function waSweeper(db: PrismaClient, now: () => number = Date.now, line: WaLine = 'CS') {
  const number = line === 'CS' ? 2 : 3;
  let purgeAt = Number.NEGATIVE_INFINITY;
  return async function tick(): Promise<void> {
    const cfg = waConfig(process.env, line);
    if (!cfg.ready) return;
    const at = () => new Date(now());
    const job = async (name: string, work: () => Promise<unknown>) => {
      try {
        await work();
      } catch (error) {
        console.error(`wa sweep: ${name} failed`, (error as Error)?.name);
        if (alarms.admit(`${line}:${name}`) !== null) await sendAlarm(`WhatsApp nomor ${number}: the ${name} job failed (${(error as Error)?.name ?? 'error'})`).catch(() => undefined);
      }
    };
    if (line === 'CS') {
      await job('opt-out push', () => pushDue({ db, cfg, now: at }));
      await job('opt-out pull', () => pullPeer({ db, cfg, now: at }));
    }
    await job('inbound backlog', () => processBacklog({ db, cfg, n8n: n8nConfig(), now: at }));
    if (line === 'SALES') await job('lead hand-over', () => finishDue({ db, cfg, n8n: n8nConfig(), now: at }));
    if (line === 'SALES') await job('chat SLA', () => sweepSalesChats(db, cfg, at()));
    // SA-5: the automatic sequences (a no-op unless SALES_SEQUENCES_ENABLED); before the send queue so what they queue goes out this tick.
    if (line === 'SALES') await job('sequences', async () => ((await isAgentStopped(db, 'tindak-lanjut')) ? null : runSequences({ db, cfg, now: at })));
    // SA-6: the booking reminders (a no-op unless SALES_BOOKING_ENABLED and its secret are set). A person can stop either agent on /tim-ai.
    if (line === 'SALES') await job('booking reminders', async () => ((await isAgentStopped(db, 'penjadwal')) ? null : runReminders({ db, cfg, now: at })));
    await job('send queue', () => sendDue({ db, cfg, now: at }));
    if (now() - purgeAt >= PURGE_EVERY_MS) {
      purgeAt = now();
      // Before the purge: a chat quiet for 30 days is closed, so the purge empties it 90 days later (owner: number 2 on
      // 23 Dec, number 3 on 24 Dec 2026). The count is logged (a number only), so chats closed this way are seen, not silent.
      await job('idle close', async () => {
        const closed = await closeIdle({ db, cfg, now: at });
        if (closed > 0) console.warn(`wa sweep: idle close closed ${closed} conversation(s) on number ${number}`);
      });
      // AI-1: order drafts past their 15 minutes: the draft and the pin, address and summary it kept are emptied.
      if (line === 'CS') await job('order drafts', () => purgeDrafts({ db, cfg, now: at }));
      await job('retention purge', () => db.$queryRaw`SELECT wa_purge_expired(${cfg.legalEntityId}::uuid)`);
      // AI-19b: the assist drafts (24 h unused, 7 days after use, a summary with its messages), also when the assist switches are off again.
      await job('assist drafts', () => db.$queryRaw`SELECT assist_purge_expired(${cfg.legalEntityId}::uuid)`);
      if (line === 'SALES') await job('abandoned answers', () => purgeAbandoned({ db, cfg, n8n: null }));
      if (line === 'SALES' && bookingOn()) await job('old slots', () => purgeSlots(db, cfg.legalEntityId));
    }
  };
}
