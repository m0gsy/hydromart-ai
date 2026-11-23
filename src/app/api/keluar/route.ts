import { NextResponse, type NextRequest } from 'next/server';

import { authConfig } from '@/lib/auth/config';
import { cookieNames, cookieOptions } from '@/lib/auth/login';

/**
 * AI-3c: sign out of the AI web. The session, the authenticator ticket and any sign-in under way
 * go, so the next sign-in asks for the authenticator code again. Only a form on this site may
 * ask: the browser says where the request came from in Sec-Fetch-Site and Origin, and a page
 * elsewhere cannot forge either.
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  const cfg = authConfig();
  const site = req.headers.get('sec-fetch-site');
  const from = req.headers.get('origin');
  const ours = site === 'same-origin' || (cfg !== null && from === cfg.aiWebOrigin);
  if (!ours) return new NextResponse(null, { status: 403 });

  // Relative without a configured origin: the request's own Host is not trusted to name one.
  const res = cfg
    ? NextResponse.redirect(new URL('/keluar', cfg.aiWebOrigin), 303)
    : new NextResponse(null, { status: 303, headers: { Location: '/keluar' } });
  // Both spellings: a server whose address moved between http and https still clears the old ones.
  for (const secure of [true, false]) {
    for (const name of Object.values(cookieNames(secure))) res.cookies.set(name, '', cookieOptions(secure, 0));
  }
  res.headers.set('Cache-Control', 'no-store');
  return res;
}
