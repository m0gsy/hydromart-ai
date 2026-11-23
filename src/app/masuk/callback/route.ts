import { NextResponse, type NextRequest } from 'next/server';

import { authConfig } from '@/lib/auth/config';
import { completeSignIn, failPath, type Step } from '@/lib/auth/handoff';
import { CODE, cookieNames, cookieOptions, decodeLogin, sameText } from '@/lib/auth/login';

/**
 * AI-3c: where hydromart-digital sends the browser with the one-time code. The state must be the
 * one this browser sent out, or the code is not traded at all: a callback link from someone
 * else would otherwise sign this browser in as them. Every answer is a redirect, so the code
 * leaves the address bar and the history at once, and none carries a referrer.
 */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const cfg = authConfig();
  if (!cfg) return sealed(NextResponse.redirect(new URL(failPath('setelan'), req.nextUrl), 303));

  const names = cookieNames(cfg.secure);
  const login = decodeLogin(req.cookies.get(names.login)?.value);
  const code = req.nextUrl.searchParams.get('code') ?? '';
  const state = req.nextUrl.searchParams.get('state') ?? '';
  // A mismatch leaves this browser's own sign-in in progress alone: its real callback may still
  // arrive.
  const step: Step =
    login && CODE.test(code) && sameText(state, login.s)
      ? await completeSignIn(cfg, login, code, { secondFactorTicket: req.cookies.get(names.ticket)?.value })
      : { location: failPath('tautan', login?.n), cookies: [] };

  const res = NextResponse.redirect(new URL(step.location, cfg.aiWebOrigin), 303);
  for (const c of step.cookies) res.cookies.set(c.name, c.value, cookieOptions(cfg.secure, c.maxAge));
  return sealed(res);
}

function sealed(res: NextResponse): NextResponse {
  res.headers.set('Referrer-Policy', 'no-referrer');
  res.headers.set('Cache-Control', 'no-store');
  return res;
}
