import { NextResponse } from 'next/server';

import { teamAccess } from '@/lib/agents/access';
import { loadInbox } from '@/lib/approvals/inbox';
import { requireSession } from '@/lib/auth/session';
import { crmAccess } from '@/lib/crm/access';
import { prisma } from '@/lib/db';
import { createReader } from '@/lib/read/client';
import { APPROVALS_PATH } from '@/lib/read/load';
import { isPending } from '@/lib/read/types';
import { authConfig } from '@/lib/auth/config';

export const dynamic = 'force-dynamic';

const HD_TTL_MS = 30_000;
// ponytail: per process, per person; a restart empties it and a second replica keeps its own. Only a count that was read is kept.
const hdCache = new Map<string, { at: number; count: number }>();

/** The sum of every HD queue's count, or null when any part could not be read. */
async function hdCount(session: { sub: string; role: string; depotId: string | null; exp: number; token: string }): Promise<number | null> {
  const key = `${session.sub}|${session.role}`;
  const hit = hdCache.get(key);
  if (hit && Date.now() - hit.at < HD_TTL_MS) return hit.count;
  const cfg = authConfig();
  if (!cfg) return null;
  const reader = createReader({ apiUrl: cfg.apiUrl, token: session.token, tokenId: session.exp, account: `${session.sub}|${session.role}|${session.depotId ?? ''}` });
  const o = await reader.get(APPROVALS_PATH, {}, isPending).catch(() => null);
  if (o?.kind !== 'ok' || !o.data.queues.every((q) => q.count !== null && !q.error)) return null;
  const count = o.data.queues.reduce((sum, q) => sum + (q.count ?? 0), 0);
  hdCache.set(key, { at: Date.now(), count });
  return count;
}

/**
 * What the shell asks once per page, with the reader's own token: their role, whether the CRM lets them in
 * and the number behind "Inbox (n)". n is the open AI inbox items plus every HD queue's count; if any part
 * cannot be read it is null (the label then has no number), never 0.
 */
export async function GET(): Promise<NextResponse> {
  const headers = { 'Cache-Control': 'no-store' };
  let session;
  try {
    session = await requireSession('/');
  } catch {
    return NextResponse.json(null, { status: 401, headers }); // requireSession redirects by throwing: not signed in
  }
  let crmKind: 'full' | 'aggregate' | 'none' | null = null;
  let inbox: number | null = null;
  try {
    const [crm, team] = await Promise.all([crmAccess(session.token), teamAccess(session.token)]);
    crmKind = crm.kind === 'full' || crm.kind === 'aggregate' ? crm.kind : crm.kind === 'none' ? 'none' : null;
    const entityIds = crm.kind === 'full' || crm.kind === 'aggregate' ? crm.legalEntities.map((e) => e.id) : [];
    const ai = team.kind === 'ok' ? await loadInbox(prisma, team, new Date(), entityIds).then((r) => r.length, () => null) : team.kind === 'none' ? 0 : null;
    const hd = ai === null ? null : await hdCount(session);
    inbox = ai !== null && hd !== null ? ai + hd : null;
  } catch {
    // whatever failed, the shell still gets an answer: what is not known is null
  }
  return NextResponse.json({ role: session.role, crm: crmKind, inbox }, { headers });
}
