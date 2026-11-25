import { NextResponse, type NextRequest } from 'next/server';

import { authConfig } from '@/lib/auth/config';
import { failPath } from '@/lib/auth/handoff';
import { cookieNames, cookieOptions, REAUTH_MAX_AGE, safeNext } from '@/lib/auth/login';

/**
 * AI-7b: where a page sends the browser when the read API refuses its token (401) although the
 * token verified here. The first time, sign in again (a fresh token); a second 401 within a
 * minute means the API keeps refusing, and going round again would only spend one-time codes
 * and end in too many redirects, so the person is told instead. A page cannot set a cookie, so
 * this route does. (Links here never prefetch: React Aria's Link renders a plain anchor.) The sign-in's callback clears the cookie once it succeeds.
 */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const cfg = authConfig();
  const next = safeNext(req.nextUrl.searchParams.get('next'));
  const to = (location: string) => new NextResponse(null, { status: 303, headers: { Location: location, 'Cache-Control': 'no-store' } });
  if (!cfg) return to(failPath('setelan'));

  // The router's own fetch (a client-side navigation, or a prefetch) must neither set the mark
  // nor be redirected: it would follow the sign-in cross-origin, fail, and fall back to a hard
  // navigation that then finds the mark and gives up without trying. A plain answer that is not
  // an RSC payload makes the router do that hard navigation straight away.
  if (['rsc', 'next-router-state-tree', 'next-router-prefetch'].some((h) => req.headers.has(h))) {
    return new NextResponse(null, { status: 200, headers: { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' } });
  }

  const name = cookieNames(cfg.secure).reauth;
  if (req.cookies.get(name)?.value) return to(failPath('mati', next));

  const res = to(`/masuk?${new URLSearchParams({ next })}`);
  res.cookies.set(name, '1', cookieOptions(cfg.secure, REAUTH_MAX_AGE));
  return res;
}
