import { after } from 'next/server';
import { sendAlarm } from '@/lib/alarm';
import { prisma } from '@/lib/db';
import { eventGateConfig, n8nConfig } from '@/lib/events/config';
import { markOnboarded } from '@/lib/crm/onboarded';
import { applyHoldChange } from '@/lib/depot/hold';
import { forwardDue } from '@/lib/events/forward';
import { MAX_BODY_BYTES, receiveDelivery } from '@/lib/events/ingress';
import { readBody } from '@/lib/http-body';

// Every delivery is its own request: nothing here is prerendered or cached.
export const dynamic = 'force-dynamic';

/**
 * AI-5: where hydromart-digital's admin-service delivers its signed events (registered at its
 * /hq/webhooks as `<AI_WEB_URL>/api/ingress/hd`). Public by necessity, trusted by signature only;
 * see src/lib/events/ingress.ts for the answers. A new event is handed to n8n right after the
 * answer goes out, and by the sweep (src/instrumentation.ts) whenever that hand-over failed.
 */
export async function POST(request: Request) {
  const rawBody = await readBody(request, MAX_BODY_BYTES);
  if (!rawBody) return new Response(null, { status: 413 });
  const status = await receiveDelivery(rawBody, request.headers, {
    db: prisma,
    config: eventGateConfig(),
    nowSeconds: Math.floor(Date.now() / 1000),
    onboard: (payload) => markOnboarded(prisma, payload),
    applyHold: (payload) => applyHoldChange(prisma, payload),
    forwardLater: (eventId) =>
      after(async () => {
        const n8n = n8nConfig();
        if (!n8n) return;
        await forwardDue({ db: prisma, n8n }, { eventId }).catch((error: unknown) =>
          console.error('event gate: hand-over after the answer failed', error),
        );
      }),
    alarmLater: (text) => after(() => sendAlarm(text).then(() => undefined)),
  });
  return new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
}
