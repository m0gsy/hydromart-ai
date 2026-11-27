// AI-30: what every write of the claim and content screens does first: the session, then the person's
// access asked of hydromart-digital AGAIN (the token's role is up to 15 minutes old), then the rule.
// The result travels back as a code in the query string. Not a server-action file: the actions.ts files import it.
import { redirect } from 'next/navigation';

import { teamAccess } from '@/lib/agents/access';
import type { Who } from '@/lib/agents/control';
import type { TeamAccess } from '@/lib/agents/rules';
import { requireSession } from '@/lib/auth/session';

export const text = (form: FormData, key: string) => {
  const v = form.get(key);
  return typeof v === 'string' ? v.trim() : '';
};
export const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Outcome = { ok: true; done: string; id: string } | { ok: false; error: string };

/** Runs `run` for the signed-in person and redirects: to `${base}/<id>` on success when `toItem`, else back to `path`. */
export async function act(path: string, base: string, toItem: boolean, run: (who: Who, access: TeamAccess) => Promise<Outcome>): Promise<never> {
  const session = await requireSession(path);
  const access = await teamAccess(session.token);
  if (access.kind !== 'ok') redirect(`${path}?e=NOT_ALLOWED`);
  const r = await run({ sub: session.sub, role: access.role }, access);
  if (!r.ok) redirect(`${path}?e=${r.error}`);
  redirect(`${toItem ? `${base}/${r.id}` : path}?ok=${r.done}`);
}
