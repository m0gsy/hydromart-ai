// AI-24b: the signed link of a document. Token = `<id>.<sig>`, sig = base64url(HMAC-SHA256(secret, `q|id|link_version`))
// cut to 32 characters (`i|` for an invoice, AI-25b: a quote token never opens an invoice and the other way round). Nothing is stored but link_version: bumping it kills every older link, and anyone who knows the
// secret can re-derive a link. DOC_LINK_SECRET_NEXT is accepted for verifying while rotating; signing uses the first only.
import { createHmac, timingSafeEqual } from 'node:crypto';

type Env = Record<string, string | undefined>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SIG = /^[A-Za-z0-9_-]{32}$/;
const SIG_LEN = 32;

/** q = quote or proposal (/dok/p), i = invoice (/dok/i). */
export type DocLinkKind = 'q' | 'i';
const mac = (secret: string, id: string, version: number, kind: DocLinkKind): string => createHmac('sha256', secret).update(`${kind}|${id}|${version}`).digest('base64url').slice(0, SIG_LEN);

/** The token for a quote, or null when there is no secret. */
export function signToken(id: string, version: number, env: Env = process.env, kind: DocLinkKind = 'q'): string | null {
  const secret = env.DOC_LINK_SECRET?.trim();
  return secret ? `${id}.${mac(secret, id, version, kind)}` : null;
}

/** The parts of a well-formed token, or null: the shape is checked before anything touches the database. */
export function parseToken(token: unknown): { id: string; sig: string } | null {
  if (typeof token !== 'string' || token.length > 100) return null;
  const [id, sig, extra] = token.split('.');
  return extra === undefined && id && sig && UUID.test(id) && SIG.test(sig) ? { id, sig } : null;
}

/** True when `sig` is the signature of this id and version under the secret or the next one. Constant time per candidate. */
export function sigMatches(id: string, version: number, sig: string, env: Env = process.env, kind: DocLinkKind = 'q'): boolean {
  const got = Buffer.from(sig);
  let ok = false;
  for (const s of [env.DOC_LINK_SECRET, env.DOC_LINK_SECRET_NEXT]) {
    const secret = s?.trim();
    if (!secret) continue;
    const want = Buffer.from(mac(secret, id, version, kind));
    if (want.length === got.length && timingSafeEqual(want, got)) ok = true;
  }
  return ok;
}

/** The public address of a quote's page, or null when the links are not configured or AI_WEB_URL is not an address. */
export function linkUrl(id: string, version: number, env: Env = process.env, kind: DocLinkKind = 'q'): string | null {
  const token = signToken(id, version, env, kind);
  try {
    return token ? `${new URL(env.AI_WEB_URL ?? '').origin}/dok/${kind === 'q' ? 'p' : 'i'}/${token}` : null;
  } catch {
    return null;
  }
}
