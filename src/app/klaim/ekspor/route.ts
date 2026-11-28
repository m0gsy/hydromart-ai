// AI-15: the claims for the outside legal reviewer as CSV. Read by aiTeamRead (the same people who see the registry).
import { teamAccess } from '@/lib/agents/access';
import { exportRows, toCsv } from '@/lib/claims/export';
import { STATUS_LABEL } from '@/lib/claims/labels';
import { requireSession } from '@/lib/auth/session';
import { prisma } from '@/lib/db';
import { wibDate } from '@/lib/read/format';

export const dynamic = 'force-dynamic';

export async function GET(req: Request): Promise<Response> {
  const session = await requireSession('/klaim/ekspor');
  const access = await teamAccess(session.token);
  if (access.kind !== 'ok') return new Response('Tidak diizinkan', { status: 403 });
  const p = new URL(req.url).searchParams;
  const status = p.get('status') ?? undefined;
  const day = wibDate(Date.now());
  const { rows, truncated } = await exportRows(prisma, { status: status && Object.hasOwn(STATUS_LABEL, status) ? status : undefined, open: p.get('hukum') === 'belum', day });
  return new Response(toCsv(rows), {
    headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="klaim-${day}.csv"`, 'cache-control': 'no-store', ...(truncated ? { 'x-truncated': 'true' } : {}) },
  });
}
