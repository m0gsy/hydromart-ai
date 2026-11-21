import { pingDatabase } from '@/lib/db';
import { checkHealth } from '@/lib/health';

// Never prerendered or cached: an answer from build time, or from a minute ago, is not one.
export const dynamic = 'force-dynamic';

/** The machine probe: 200 when healthy, 503 when not, for deploy gates and uptime checks. */
export async function GET() {
  const health = await checkHealth(pingDatabase);
  return Response.json(health, {
    status: health.status === 'ok' ? 200 : 503,
    headers: { 'Cache-Control': 'no-store' },
  });
}
