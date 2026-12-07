// AI-18b: what every video file route checks first, in this order: the switches (404 while either is blank, before anything
// is read), for a write the page's own origin (a page elsewhere cannot forge Origin), the session, then the person's access
// asked of hydromart-digital again. `read`: anyone who may open /video/<post>; `writer`: mayWriteClaim; `write`: a writer's
// change, which also needs the origin. Answers are JSON with a code and the words to show.
import type { TeamAccess } from '@/lib/agents/rules';
import { teamAccess } from '@/lib/agents/access';
import { authConfig } from '@/lib/auth/config';
import { requireSession, type Session } from '@/lib/auth/session';
import { mayWriteClaim } from '@/lib/claims/rules';

import { renderEnabled } from './config';

export const reply = (status: number, body: unknown): Response => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

/** Where a redirect thrown by next/navigation goes (its digest is NEXT_REDIRECT;type;url;status;), or null for any other error. */
function redirectTarget(e: unknown): string | null {
  const d = (e as { digest?: unknown } | null)?.digest;
  return typeof d === 'string' && d.startsWith('NEXT_REDIRECT;') ? (d.split(';')[2] ?? '') : null;
}

export async function videoCaller(req: Request, here: string, need: 'read' | 'writer' | 'write'): Promise<{ session: Session; access: TeamAccess } | Response> {
  if (!renderEnabled()) return reply(404, { code: 'NOT_FOUND', message: 'Tidak ditemukan.' });
  if (need === 'write') {
    const own = authConfig()?.aiWebOrigin;
    if (!own || req.headers.get('origin') !== own) return reply(403, { code: 'ORIGIN', message: 'Permintaan ini hanya boleh datang dari halaman Tim AI sendiri.' });
  }
  let session: Session;
  try {
    session = await requireSession(here);
  } catch (e) {
    // requireSession redirects by throwing: to the sign-in round when the person has no session or it ran out, elsewhere when
    // the AI web cannot check one (no setup, no keys from hydromart-digital), which the person cannot fix by signing in.
    const to = redirectTarget(e);
    if (to === null) throw e;
    if (to.startsWith('/masuk?')) return reply(401, { code: 'SESSION', message: 'Sesi Anda berakhir. Muat ulang halaman, lalu masuk lagi.' });
    return reply(503, { code: 'SESSION_CHECK', message: 'Sesi tidak bisa diperiksa sekarang. Coba lagi.' });
  }
  const access = await teamAccess(session.token);
  if (access.kind === 'unavailable') return reply(503, { code: 'ACCESS', message: 'Akses tidak bisa dibaca sekarang. Coba lagi.' });
  if (access.kind !== 'ok' || (need !== 'read' && !mayWriteClaim(access))) return reply(403, { code: 'NOT_ALLOWED', message: 'Peran Anda tidak boleh melakukan itu.' });
  return { session, access };
}
