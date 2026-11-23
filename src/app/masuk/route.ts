import { NextResponse, type NextRequest } from 'next/server';

import { authConfig } from '@/lib/auth/config';
import { failPath } from '@/lib/auth/handoff';
import { cookieNames, cookieOptions, encodeLogin, LOGIN_MAX_AGE, newPkce, safeNext } from '@/lib/auth/login';

/**
 * AI-3c: the start of a sign-in. A fresh PKCE pair and state go into an HttpOnly cookie, and the
 * browser goes to hydromart-digital's /ai/masuk with the challenge, the state and the address
 * the code must come back to.
 *
 * Referrer-Policy strict-origin: hydromart-digital continues without asking only when the page
 * that sent the browser is this origin (a sign-in that started here, such as a session that ran
 * out), and it learns that from the referrer. The origin is all it needs; the path stays here.
 */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const cfg = authConfig();
  // Relative: with no configured origin, the request's own Host is not trusted to name one.
  if (!cfg) return new NextResponse(null, { status: 303, headers: { Location: failPath('setelan') } });

  const { verifier, challenge, state } = newPkce();
  const target = new URL('/ai/masuk', cfg.webOrigin);
  target.search = new URLSearchParams({ challenge, state, return: cfg.returnUrl }).toString();

  const res = NextResponse.redirect(target, 303);
  const login = encodeLogin({ v: verifier, s: state, n: safeNext(req.nextUrl.searchParams.get('next')) });
  res.cookies.set(cookieNames(cfg.secure).login, login, cookieOptions(cfg.secure, LOGIN_MAX_AGE));
  res.headers.set('Referrer-Policy', 'strict-origin');
  res.headers.set('Cache-Control', 'no-store');
  return res;
}
