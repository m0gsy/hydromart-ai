import type { PrismaClient } from '@/generated/prisma/client';
import { sendAlarm } from '@/lib/alarm';
import { n8nConfig } from '@/lib/events/config';
import { AlarmThrottle } from '@/lib/n8n-failure';
import { processBacklog } from './inbound';
import { waConfig } from './config';
import { pullPeer, pushDue } from './optout-sync';
import { sendDue } from './send';

/**
 * AI-10: number 2's housekeeping, called from the AI web's 30-second tick (src/lib/sweeps.ts).
 * A no-op before any query while WA2_ENABLED is blank or the key set is incomplete. Each job has
 * its own try/catch so one failing job does not stop the others, and a failure alarms with an
 * error name only (never a number or a text). The purge runs every 6 hours.
 */
const PURGE_EVERY_MS = 6 * 3_600_000;
// A broken database would fail every job every 30 seconds: one alarm per job per hour.
const alarms = new AlarmThrottle(60 * 60_000);

export function waSweeper(db: PrismaClient, now: () => number = Date.now) {
  let purgeAt = Number.NEGATIVE_INFINITY;
  return async function tick(): Promise<void> {
    const cfg = waConfig();
    if (!cfg.ready) return;
    const at = () => new Date(now());
    const job = async (name: string, work: () => Promise<unknown>) => {
      try {
        await work();
      } catch (error) {
        console.error(`wa sweep: ${name} failed`, (error as Error)?.name);
        if (alarms.admit(name) !== null) await sendAlarm(`WhatsApp nomor 2: the ${name} job failed (${(error as Error)?.name ?? 'error'})`).catch(() => undefined);
      }
    };
    await job('opt-out push', () => pushDue({ db, cfg, now: at }));
    await job('opt-out pull', () => pullPeer({ db, cfg, now: at }));
    await job('inbound backlog', () => processBacklog({ db, cfg, n8n: n8nConfig(), now: at }));
    await job('send queue', () => sendDue({ db, cfg, now: at }));
    if (now() - purgeAt >= PURGE_EVERY_MS) {
      purgeAt = now();
      await job('retention purge', () => db.$queryRaw`SELECT wa_purge_expired(${cfg.legalEntityId}::uuid)`);
    }
  };
}
