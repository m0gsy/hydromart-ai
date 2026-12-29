import type { PrismaClient } from '@/generated/prisma/client';
import { sendAlarm } from '@/lib/alarm';
import { isAgentStopped } from '@/lib/agents/stopped';
import { AlarmThrottle } from '@/lib/n8n-failure';
import { processDue } from './meta';
import { metaLeadsConfig } from './meta-config';

/**
 * SA-4: the Lead Ads worker, called from the AI web's 30-second tick (src/lib/sweeps.ts). A no-op
 * before any query while META_LEADS_ENABLED is blank or the key set is incomplete. The id purge runs every 6 hours.
 */
const PURGE_EVERY_MS = 6 * 3_600_000;
const alarms = new AlarmThrottle(60 * 60_000);

export function metaLeadsSweeper(db: PrismaClient, now: () => number = Date.now) {
  let purgeAt = Number.NEGATIVE_INFINITY;
  return async function tick(): Promise<void> {
    const cfg = metaLeadsConfig();
    if (!cfg.ready) return;
    const job = async (name: string, work: () => Promise<unknown>) => {
      try {
        await work();
      } catch (error) {
        console.error(`meta leads sweep: ${name} failed`, (error as Error)?.name);
        if (alarms.admit(name) !== null) await sendAlarm(`Lead Ads: the ${name} job failed (${(error as Error)?.name ?? 'error'})`).catch(() => undefined);
      }
    };
    // Penerima Lead stopped by a person: the leads wait (their ids are kept 90 days) and are fetched once it is on again.
    await job('intake', async () => ((await isAgentStopped(db, 'penerima-lead')) ? 0 : processDue({ db, cfg, now: () => new Date(now()) })));
    if (now() - purgeAt >= PURGE_EVERY_MS) {
      purgeAt = now();
      await job('retention purge', () => db.$queryRaw`SELECT meta_leads_purge_expired(${cfg.legalEntityId}::uuid)`);
    }
  };
}
