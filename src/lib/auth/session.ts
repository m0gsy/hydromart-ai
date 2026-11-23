import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

import { authConfig } from './config';
import { failPath } from './handoff';
import { cookieNames } from './login';
import { currentKeys, verifyAiToken, type AiClaims } from './token';

/** The signed-in person, and the token that speaks for them to hydromart-digital. */
export type Session = AiClaims & { token: string };

/**
 * The signed-in person, or a redirect. With no token, or one that ran out (they live 15
 * minutes), the browser goes round the sign-in again; while the person's hydromart-digital
 * session lasts that needs no click, and the authenticator ticket spares the code. With no key
 * to verify anything, it says the AI web is off instead of looping.
 *
 * Every page that shows anything calls this first. A layout would not do: layouts are not
 * rendered again on every navigation, so a session that ran out would go unnoticed. Reading
 * hydromart-digital's data needs `token`, so a page cannot read any without calling it.
 */
export async function requireSession(here: string): Promise<Session> {
  const cfg = authConfig();
  if (!cfg) redirect(failPath('setelan'));
  const token = (await cookies()).get(cookieNames(cfg.secure).session)?.value;
  if (token) {
    const keys = await currentKeys(cfg.apiUrl);
    if (keys.size === 0) redirect(failPath('mati', here));
    const claims = verifyAiToken(token, keys);
    if (claims) return { ...claims, token };
  }
  redirect(`/masuk?${new URLSearchParams({ next: here })}`);
}
