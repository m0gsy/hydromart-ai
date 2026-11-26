import { n8nConfig } from '@/lib/events/config';
import { readBody } from '@/lib/http-body';
import { bearerMatches } from '@/lib/n8n-failure';

export const json = (status: number, body?: unknown) => (body === undefined ? new Response(null, { status }) : Response.json(body, { status }));

/**
 * The guard every /api/internal/n8n/* route shares (see failure/route.ts): the shared N8N_TOKEN
 * as Bearer, a small JSON object body. A Response means "refused, send this"; otherwise the body
 * and the hydromart token n8n passes along in X-Hydromart-Token (the AI web holds none of its
 * own), which is only ever used to read, never stored.
 */
export async function readN8nCall(request: Request): Promise<Response | { body: Record<string, unknown>; hydromartToken: string | null }> {
  const n8n = n8nConfig();
  if (!n8n) return json(503);
  if (!bearerMatches(request.headers.get('authorization'), n8n.token)) return json(401);
  const raw = await readBody(request, 4 * 1024);
  if (!raw) return json(413);
  let body: unknown;
  try {
    body = JSON.parse(raw.toString('utf8'));
  } catch {
    return json(400);
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return json(400);
  const token = request.headers.get('x-hydromart-token')?.trim();
  return { body: body as Record<string, unknown>, hydromartToken: token && /^[A-Za-z0-9._-]{20,4000}$/.test(token) ? token : null };
}
