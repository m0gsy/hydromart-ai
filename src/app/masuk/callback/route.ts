import { NextResponse, type NextRequest } from 'next/server';

import { authConfig } from '@/lib/auth/config';
import { completeSignIn, failPath, type Step } from '@/lib/auth/handoff';
import { CODE, cookieNames, cookieOptions, decodeLogin, sameText } from '@/lib/auth/login';
import { isLiveSession } from '@/lib/auth/token';

/**
 * AI-3c: where hydromart-digital sends the browser with the one-time code. The state must be the
 * one this browser sent out, or the code is not traded at all: a callback link from someone
 * else would otherwise sign this browser in as them. Every answer is a redirect, so the code
 * leaves the address bar and the history at once, and none carries a referrer.
 */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const cfg = authConfig();
  // Relative: with no configured origin, the request's own Host is not trusted to name one.
  if (!cfg) return sealed(new NextResponse(null, { status: 303, headers: { Location: failPath('setelan') } }));

  const names = cookieNames(cfg.secure);
  const login = decodeLogin(req.cookies.get(names.login)?.value);
  const code = req.nextUrl.searchParams.get('code') ?? '';
  const state = req.nextUrl.searchParams.get('state') ?? '';
  let step: Step;
  if (login && CODE.test(code) && sameText(state, login.s)) {
    step = await completeSignIn(cfg, login, code, { secondFactorTicket: req.cookies.get(names.ticket)?.value });
  } else if (await isLiveSession(cfg.apiUrl, req.cookies.get(names.session)?.value)) {
    // Two tabs signed in at once: the other one's sign-in replaced this one's state and has
    // finished. This code is left to run out; the person is signed in already.
    step = { location: login?.n ?? '/', cookies: [] };
  } else {
    // A mismatch leaves this browser's own sign-in in progress alone: its real callback may
    // still arrive.
    step = { location: failPath('tautan', login?.n), cookies: [] };
  }

  const res = NextResponse.redirect(new URL(step.location, cfg.aiWebOrigin), 303);
  for (const c of step.cookies) res.cookies.set(c.name, c.value, cookieOptions(cfg.secure, c.maxAge));
  return sealed(res);
}

function sealed(res: NextResponse): NextResponse {
  res.headers.set('Referrer-Policy', 'no-referrer');
  res.headers.set('Cache-Control', 'no-store');
  return res;
}
