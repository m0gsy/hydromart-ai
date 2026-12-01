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

/**
 * What the shell asks once per page, with the reader's own token: their role, whether the CRM lets them in
 * and the number behind "Inbox (n)". n is the open AI inbox items plus every HD queue's count; if any part
 * cannot be read it is null (the label then has no number), never 0.
 */
export async function GET(): Promise<NextResponse> {
  const none = (status: number) => NextResponse.json(null, { status, headers: { 'Cache-Control': 'no-store' } });
  let session;
  try {
    session = await requireSession('/');
  } catch {
    return none(401); // requireSession redirects by throwing: not signed in
  }
  const cfg = authConfig();
  const [crm, team] = await Promise.all([crmAccess(session.token), teamAccess(session.token)]);
  const entityIds = crm.kind === 'full' || crm.kind === 'aggregate' ? crm.legalEntities.map((e) => e.id) : [];

  const ai = team.kind === 'ok' ? await loadInbox(prisma, team, new Date(), entityIds).then((r) => r.length, () => null) : team.kind === 'none' ? 0 : null;
  let hd: number | null = null;
  if (cfg) {
    const reader = createReader({ apiUrl: cfg.apiUrl, token: session.token, tokenId: session.exp, account: `${session.sub}|${session.role}|${session.depotId ?? ''}` });
    const o = await reader.get(APPROVALS_PATH, {}, isPending).catch(() => null);
    if (o?.kind === 'ok' && o.data.queues.every((q) => q.count !== null && !q.error)) hd = o.data.queues.reduce((sum, q) => sum + (q.count ?? 0), 0);
  }
  return NextResponse.json(
    { role: session.role, crm: crm.kind === 'full' || crm.kind === 'aggregate' ? crm.kind : 'none', inbox: ai !== null && hd !== null ? ai + hd : null },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
