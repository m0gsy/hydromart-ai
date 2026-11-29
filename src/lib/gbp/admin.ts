/**
 * AI-20b: what a person does to the Google Business set-up: load the locations, switch one on, pause or release
 * posting, retry a failed post. Server actions call these after the session and a fresh access check; the rule
 * (aiTeamManage) is checked here again. Pausing is open to any team member (the safe direction); everything else
 * needs aiTeamManage, a retry the writers of the calendar.
 */
import type { PrismaClient } from '@/generated/prisma/client';
import type { Who } from '@/lib/agents/control';
import type { TeamAccess } from '@/lib/agents/rules';
import { logWork } from '@/lib/agents/spend';
import { mayDecideClaim, mayWriteClaim } from '@/lib/claims/rules';

import type { GbpClient } from './client';

export type AdminResult = { ok: true; done: string; id: string } | { ok: false; error: string };
const fail = (error: string): AdminResult => ({ ok: false, error });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** "Muat lokasi dari Google": new places arrive INACTIVE; a known place only has its title and verified flag refreshed. */
export async function loadLocations(db: PrismaClient, access: TeamAccess, client: GbpClient): Promise<AdminResult> {
  if (!mayDecideClaim(access)) return fail('NOT_ALLOWED');
  const res = await client.listLocations();
  if (!res.ok) return fail('GOOGLE_FAILED');
  for (const l of res.data) {
    await db.gbpLocation.upsert({ where: { googleName: l.name }, create: { googleName: l.name, title: l.title, verified: l.verified }, update: { title: l.title, verified: l.verified } });
  }
  return { ok: true, done: 'LOADED', id: '' };
}

export async function setLocationActive(db: PrismaClient, access: TeamAccess, id: string, active: boolean): Promise<AdminResult> {
  if (!mayDecideClaim(access)) return fail('NOT_ALLOWED');
  if (!UUID.test(id)) return fail('NO_ITEM');
  const { count } = await db.gbpLocation.updateMany({ where: active ? { id, verified: true } : { id }, data: { active } });
  return count === 1 ? { ok: true, done: 'LOCATION_SAVED', id } : fail(active ? 'NOT_VERIFIED' : 'NO_ITEM');
}

export async function setPaused(db: PrismaClient, who: Who, access: TeamAccess, paused: boolean, now: Date = new Date()): Promise<AdminResult> {
  if (!access.read || (!paused && !mayDecideClaim(access))) return fail('NOT_ALLOWED');
  await db.gbpState.updateMany({ where: { id: 1 }, data: { paused } });
  await logWork(db, { agentId: 'reputasi', kind: paused ? 'GBP_PAUSED' : 'GBP_RELEASED', summary: `by=${who.sub}`, outcome: 'DONE', at: now });
  return { ok: true, done: paused ? 'PAUSED' : 'RELEASED', id: '' };
}

/** "Coba lagi": a FAILED publication goes back to QUEUED with no tries used. */
export async function retryPublication(db: PrismaClient, access: TeamAccess, contentItemId: string, publicationId: string, checked = false): Promise<AdminResult> {
  if (!mayWriteClaim(access)) return fail('NOT_ALLOWED');
  if (!UUID.test(contentItemId) || !UUID.test(publicationId)) return fail('NO_ITEM');
  // A post that may already be live (AMBIGUOUS) is only re-sent after a person says they looked on Google.
  const where = { id: publicationId, contentItemId, status: 'FAILED' as const, ...(checked ? {} : { NOT: { errorCode: 'AMBIGUOUS' } }) };
  const { count } = await db.gbpPublication.updateMany({ where, data: { status: 'QUEUED', attempts: 0, errorCode: null, startedAt: null } });
  if (count === 1) return { ok: true, done: 'RETRIED', id: contentItemId };
  const unchecked = !checked && (await db.gbpPublication.count({ where: { id: publicationId, contentItemId, status: 'FAILED', errorCode: 'AMBIGUOUS' } })) === 1;
  return fail(unchecked ? 'NEED_CHECK' : 'WRONG_STATE');
}
