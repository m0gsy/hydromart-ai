// AI-5, test only: stands in for hydromart-digital's public API and for the alert channel, so
// the n8n workflows can run end to end in CI (scripts/n8n-e2e/driver.mjs).
//
//   POST /auth/api/v1/auth/machine/token   the machine account trade (contracts/ai-v1/auth.openapi.json)
//   POST /crm/api/v1/notifications/external/franchise-application-submitted
//                                          the notification route; city "GAGAL" answers 500
//   POST /crm/api/v1/notifications/external/morning-summary
//                                          AI-9's trigger, as crm-service answers it
//   POST /crm/api/v1/notifications/external/customer-reminders
//                                          HD-18's trigger: {kind, date} only, today in WIB
//   POST /crm/api/v1/notifications/external/maintenance-due
//                                          HD-15's sweep trigger: {date} only, today in WIB
//   POST /crm/api/v1/notifications/external/ai-access-requested
//                                          AI-7d's trigger as crm-service takes it: ids only, and the
//                                          first try of each eventId answers 503 (the retry path)
//   POST /crm/api/v1/notifications/external/ai-lead-notice
//                                          AI-14: a lead of the public form (kind NEW, REMIND or ESCALATE), ids and the
//                                          place only; the first try of each eventId answers 503
//   POST /crm/api/v1/notifications/external/ai-cs-notice
//                                          AI-11: a chat handed to CS or overdue (kind NEW, REMIND or ESCALATE): kind, eventId and
//                                          conversationId ONLY (a stray field such as a number or a text is a 400); the first try of each eventId answers 503
//   POST /order/api/v1/machine/orders/by-phone
//                                          AI-10 / HD-18: the orders of one number as the machine route answers them:
//                                          0800000000 has none (200, empty), 0800000503 answers 503, any other gets one order
//   POST /order/api/v1/machine/orders/wa/catalog | /wa/quote | /wa | /wa/cancel
//                                          AI-1 / HD-3: WhatsApp ordering. Personal data nested under customer (a top-level
//                                          msisdn is a 400); customer.msisdn 0800000503 answers 503, any other a business kind
//   POST /alert                            the alert webhook the AI web posts to
//   GET  /calls                            what arrived, for the driver to check
//
// Env: MOCK_PORT (9911), MOCK_MACHINE_ID, MOCK_MACHINE_SECRET.
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';

const PORT = Number(process.env.MOCK_PORT || 9911);
const ACCESS_TOKEN = 'mock-access-token';
const calls = { tokens: 0, refusedTokens: 0, notifications: [], refusedNotifications: 0, morningSummaries: [], refusedMorningSummaries: 0, reminders: [], maintenance: [], accessRequests: [], accessAttempts: [], leadNotices: [], leadAttempts: [], csNotices: [], csAttempts: [], orderLookups: [], waOrders: [], alerts: [] };

// The driver flips which reminder kind answers truncated: true (none at first): POST /mode.
let truncatedKind = null;

function readJson(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      try {
        resolve(JSON.parse(raw || '{}'));
      } catch {
        resolve(null);
      }
    });
  });
}

function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(body === undefined ? '' : JSON.stringify(body));
}

createServer(async (req, res) => {
  const body = req.method === 'POST' ? await readJson(req) : null;
  if (req.method === 'GET' && req.url === '/calls') return send(res, 200, calls);
  if (req.method === 'POST' && req.url === '/auth/api/v1/auth/machine/token') {
    if (body?.accountId !== process.env.MOCK_MACHINE_ID || body?.secret !== process.env.MOCK_MACHINE_SECRET) {
      calls.refusedTokens += 1;
      return send(res, 401, { message: 'Unknown account, wrong secret, or a secret past its day' });
    }
    calls.tokens += 1;
    return send(res, 200, { tokenType: 'Bearer', accessToken: ACCESS_TOKEN, expiresIn: 900 });
  }
  if (req.method === 'POST' && req.url === '/crm/api/v1/notifications/external/franchise-application-submitted') {
    if (req.headers.authorization !== `Bearer ${ACCESS_TOKEN}`) {
      calls.refusedNotifications += 1;
      return send(res, 401, { message: 'Invalid or expired access token.' });
    }
    if (body?.city === 'GAGAL') return send(res, 500, { message: 'simulated failure' });
    calls.notifications.push({ workflow: req.headers['x-workflow'] ?? null, body });
    return send(res, 200, { id: randomUUID() });
  }
  if (req.method === 'POST' && req.url === '/crm/api/v1/notifications/external/morning-summary') {
    if (req.headers.authorization !== `Bearer ${ACCESS_TOKEN}`) {
      calls.refusedNotifications += 1;
      return send(res, 401, { message: 'Invalid or expired access token.' });
    }
    // As crm-service: the summary of today in WIB only, and the eventId naming that day.
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());
    if (body?.date !== today || body?.eventId !== `morning-summary:${today}`) {
      calls.refusedMorningSummaries += 1;
      return send(res, 400, { message: 'date must be today in Asia/Jakarta' });
    }
    calls.morningSummaries.push({ workflow: req.headers['x-workflow'] ?? null, body });
    return send(res, 200, { date: body.date, recipients: 1, notified: 1, nothingWaiting: 0, whatsapp: 'pending' });
  }
  if (req.method === 'POST' && ['customer-reminders', 'maintenance-due'].some((r) => req.url === `/crm/api/v1/notifications/external/${r}`)) {
    if (req.headers.authorization !== `Bearer ${ACCESS_TOKEN}`) {
      calls.refusedNotifications += 1;
      return send(res, 401, { message: 'Invalid or expired access token.' });
    }
    // As crm-service: only the listed fields, and the date of today in WIB.
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());
    const reminders = req.url.endsWith('customer-reminders');
    const kinds = ['SUBSCRIPTION_TOMORROW', 'POINTS_EXPIRING', 'UNPAID_ORDER'];
    const keys = reminders ? ['kind', 'date'] : ['date'];
    if (!body || Object.keys(body).sort().join() !== keys.sort().join() || body.date !== today || (reminders && !kinds.includes(body.kind))) {
      return send(res, 400, { message: 'VALIDATION_ERROR' });
    }
    (reminders ? calls.reminders : calls.maintenance).push({ workflow: req.headers['x-workflow'] ?? null, body });
    return send(
      res,
      200,
      reminders
        ? { kind: body.kind, date: body.date, candidates: 0, ...(body.kind === 'SUBSCRIPTION_TOMORROW' ? {} : { truncated: body.kind === truncatedKind }), notified: 0, skipped: 0, whatsapp: 'pending' }
        : { date: body.date, depots: 0, items: 0, notified: 0, remindLater: 0, whatsapp: 'pending' },
    );
  }
  if (req.method === 'POST' && req.url === '/crm/api/v1/notifications/external/ai-access-requested') {
    if (req.headers.authorization !== `Bearer ${ACCESS_TOKEN}`) {
      calls.refusedNotifications += 1;
      return send(res, 401, { message: 'Invalid or expired access token.' });
    }
    // As crm-service: only these fields (a name or a sentence is a 400), and the first try of an
    // eventId is a 503, so the driver sees the same event retried and completed.
    const known = ['eventId', 'requesterAccountId', 'legalEntityIds', 'group'];
    if (!body || Object.keys(body).some((k) => !known.includes(k)) || !/^ai-access-request:/.test(String(body.eventId))) {
      calls.accessAttempts.push({ eventId: body?.eventId ?? null, status: 400 });
      return send(res, 400, { message: 'VALIDATION_ERROR' });
    }
    const tries = calls.accessAttempts.filter((a) => a.eventId === body.eventId).length;
    if (tries === 0) {
      calls.accessAttempts.push({ eventId: body.eventId, status: 503 });
      return send(res, 503, { message: 'simulated outage' });
    }
    calls.accessAttempts.push({ eventId: body.eventId, status: 200 });
    calls.accessRequests.push({ workflow: req.headers['x-workflow'] ?? null, body });
    return send(res, 200, { recipients: 1, notified: 1, whatsapp: 'pending' });
  }
  if (req.method === 'POST' && req.url === '/crm/api/v1/notifications/external/ai-lead-notice') {
    if (req.headers.authorization !== `Bearer ${ACCESS_TOKEN}`) {
      calls.refusedNotifications += 1;
      return send(res, 401, { message: 'Invalid or expired access token.' });
    }
    // As crm-service: only these fields (never a name or a phone number), a place in both city and province, a known kind.
    const known = ['eventId', 'kind', 'prospectId', 'legalEntityId', 'city', 'province', 'picAccountId'];
    if (!body || Object.keys(body).some((k) => !known.includes(k)) || !body.city || !body.province || !['NEW', 'REMIND', 'ESCALATE'].includes(body.kind) || !/^ai-lead(-overdue)?:/.test(String(body.eventId))) {
      calls.leadAttempts.push({ eventId: body?.eventId ?? null, status: 400 });
      return send(res, 400, { message: 'VALIDATION_ERROR' });
    }
    if (!calls.leadAttempts.some((a) => a.eventId === body.eventId)) {
      calls.leadAttempts.push({ eventId: body.eventId, status: 503 });
      return send(res, 503, { message: 'simulated outage' });
    }
    calls.leadAttempts.push({ eventId: body.eventId, status: 200 });
    calls.leadNotices.push({ workflow: req.headers['x-workflow'] ?? null, body });
    return send(res, 200, { recipients: 1, notified: 1, whatsapp: 'pending' });
  }
  if (req.method === 'POST' && req.url === '/crm/api/v1/notifications/external/ai-cs-notice') {
    if (req.headers.authorization !== `Bearer ${ACCESS_TOKEN}`) {
      calls.refusedNotifications += 1;
      return send(res, 401, { message: 'Invalid or expired access token.' });
    }
    // As crm-service: exactly these three fields (never a number, name or text), a known kind, an eventId that names the conversation.
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
    const ok =
      body &&
      Object.keys(body).sort().join() === 'conversationId,eventId,kind' &&
      uuid.test(String(body.conversationId)) &&
      (body.kind === 'NEW'
        ? new RegExp(`^ai-cs:${body.conversationId}(:[0-9]{1,6})?$`).test(String(body.eventId))
        : ['REMIND', 'ESCALATE'].includes(body.kind) && new RegExp(`^ai-cs-overdue:${body.conversationId}:${body.kind}(:[0-9]{1,6})?$`).test(String(body.eventId)));
    if (!ok) {
      calls.csAttempts.push({ eventId: body?.eventId ?? null, status: 400 });
      return send(res, 400, { message: 'VALIDATION_ERROR' });
    }
    if (!calls.csAttempts.some((a) => a.eventId === body.eventId)) {
      calls.csAttempts.push({ eventId: body.eventId, status: 503 });
      return send(res, 503, { message: 'simulated outage' });
    }
    calls.csAttempts.push({ eventId: body.eventId, status: 200 });
    calls.csNotices.push({ workflow: req.headers['x-workflow'] ?? null, body });
    return send(res, 200, { recipients: 1, notified: 1, whatsapp: 'pending' });
  }
  if (req.method === 'POST' && req.url === '/order/api/v1/machine/orders/by-phone') {
    if (req.headers.authorization !== `Bearer ${ACCESS_TOKEN}`) {
      calls.refusedNotifications += 1;
      return send(res, 401, { message: 'Invalid or expired access token.' });
    }
    // As HD-18: only {msisdn}. The number is never kept here, only that a lookup came, from which workflow, and how it was answered.
    if (!body || Object.keys(body).join() !== 'msisdn' || typeof body.msisdn !== 'string' || body.msisdn.length > 32) return send(res, 400, { message: 'VALIDATION_ERROR' });
    calls.orderLookups.push({ workflow: req.headers['x-workflow'] ?? null, status: body.msisdn === '0800000503' ? 503 : 200 });
    if (body.msisdn === '0800000503') return send(res, 503, { message: 'simulated outage' });
    if (body.msisdn === '0800000000') return send(res, 200, { orders: [] });
    return send(res, 200, {
      orders: [
        {
          orderNumber: 'HM-20261125-000123',
          createdAt: '2026-11-25 09:41',
          items: [{ name: 'Galon 19L', quantity: 2 }],
          total: 38000,
          paymentStatus: 'PENDING',
          paymentMethod: 'QRIS',
          status: 'PREPARING',
          depot: 'Depot Pekayon',
          deliveryWindow: '09:00-12:00',
          scheduledFor: '2026-11-26 09:00',
        },
      ],
    });
  }
  const waCall = { '/order/api/v1/machine/orders/wa/catalog': 'catalog', '/order/api/v1/machine/orders/wa/quote': 'quote', '/order/api/v1/machine/orders/wa': 'place', '/order/api/v1/machine/orders/wa/cancel': 'cancel' }[req.url];
  if (req.method === 'POST' && waCall) {
    if (req.headers.authorization !== `Bearer ${ACCESS_TOKEN}`) {
      calls.refusedNotifications += 1;
      return send(res, 401, { message: 'Invalid or expired access token.' });
    }
    // As HD-3: personal data only under customer. Kept here: which call, from which workflow, how answered, and the top-level keys (never a value).
    const msisdn = body?.customer?.msisdn;
    if (typeof msisdn !== 'string' || ['msisdn', 'name', 'location', 'address', 'landmark'].some((k) => k in body)) return send(res, 400, { message: 'VALIDATION_ERROR' });
    const status = msisdn === '0800000503' ? 503 : 200;
    calls.waOrders.push({ call: waCall, workflow: req.headers['x-workflow'] ?? null, status, keys: Object.keys(body).sort() });
    if (status === 503) return send(res, 503, { message: 'simulated outage' });
    if (waCall === 'cancel') return send(res, 200, { kind: 'CANCELLED', orderNumber: body.orderNumber, method: 'CASH' });
    if (waCall === 'place') return send(res, 200, { kind: 'PLACED', orderNumber: 'HM-20261224-000001', trackingToken: 'a'.repeat(32), method: body.method, total: body.expectedTotal, updates: 'RECORDED' });
    if (waCall === 'catalog') return send(res, 200, { kind: 'CATALOG', depot: { name: 'Depot Uji' }, products: [{ productId: randomUUID(), name: 'Galon 19L', unitPrice: 19000 }] });
    return send(res, 200, { kind: 'DEPOT_CLOSED' });
  }
  if (req.method === 'POST' && req.url === '/mode') {
    truncatedKind = body?.truncatedKind ?? null;
    return send(res, 204);
  }
  if (req.method === 'POST' && req.url === '/alert') {
    calls.alerts.push(body);
    return send(res, 204);
  }
  return send(res, 404, { message: 'not here' });
}).listen(PORT, () => console.log(`mock listening on ${PORT}`));
