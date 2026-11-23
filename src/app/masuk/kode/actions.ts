'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

import { authConfig } from '@/lib/auth/config';
import { completeSignIn, failPath, parseFactor } from '@/lib/auth/handoff';
import { cookieNames, cookieOptions, decodeLogin } from '@/lib/auth/login';

export type CodeState = { error: string | null };

/**
 * AI-3c: the authenticator step (HD-4). The code that came back waits in the HttpOnly login
 * cookie; with the 6 digits from the person's app, or one recovery code, it is traded again.
 * Something that is neither is refused here, before auth-service sees it, because any failure
 * there spends the code and the sign-in starts over.
 */
export async function submitCode(_previous: CodeState, form: FormData): Promise<CodeState> {
  const cfg = authConfig();
  if (!cfg) redirect(failPath('setelan'));
  const jar = await cookies();
  const login = decodeLogin(jar.get(cookieNames(cfg.secure).login)?.value);
  if (!login?.c) redirect(failPath('kedaluwarsa'));

  const factor = parseFactor(form.get('kode'));
  if (!factor) return { error: 'Isi 6 angka dari aplikasi autentikator, atau satu kode pemulihan.' };

  const step = await completeSignIn(cfg, login, login.c, factor);
  for (const c of step.cookies) jar.set(c.name, c.value, cookieOptions(cfg.secure, c.maxAge));
  redirect(step.location);
}
