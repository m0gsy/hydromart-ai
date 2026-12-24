// AI-5, test only: drives the whole event path once, as it runs on the server.
//
//   signed event -> AI web /api/ingress/hd -> hd_events -> n8n webhook -> machine token ->
//   notification route (scripts/n8n-e2e/mock.mjs stands in for hydromart-digital)
//
// and the failure path: a notification that fails makes the workflow fail, n8n's alarm workflow
// reports to the AI web, and the AI web posts the alarm to the alert webhook (the mock again).
// Then AI-9's scheduled morning summary (every minute in the test copy, rewrite.mjs): a machine
// token, then one call carrying only the WIB date.
//
// AI-7d: an access request the AI web raised itself (CI writes the row and its event into the
// database before this runs): n8n sends the ids only, retries after a 503 and finishes on the 200.
//
// Env: AIWEB_URL, HD_EVENT_SECRET, MOCK_URL, N8N_URL and N8N_TOKEN (the WhatsApp order lookup, AI-10), and for the access request ACCESS_EVENT_ID,
// ACCESS_REQUESTER_ID. Exit 0 when every check held.
import { createHmac, randomUUID } from 'node:crypto';

const AIWEB = process.env.AIWEB_URL || 'http://localhost:3000';
const MOCK = process.env.MOCK_URL || 'http://localhost:9911';
const SECRET = process.env.HD_EVENT_SECRET;
if (!SECRET) throw new Error('HD_EVENT_SECRET is not set');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function deliver(event, { secret = SECRET } = {}) {
  const raw = JSON.stringify(event);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = 'sha256=' + createHmac('sha256', secret).update(`${timestamp}.${raw}`).digest('hex');
  const res = await fetch(`${AIWEB}/api/ingress/hd`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-hydromart-event': event.event,
      'x-hydromart-delivery': event.id,
      'x-hydromart-timestamp': timestamp,
      'x-hydromart-signature': signature,
    },
    body: raw,
  });
  return res.status;
}

function application(city) {
  const applicationId = randomUUID();
  return {
    id: randomUUID(),
    event: 'franchise.application_submitted',
    occurredAt: new Date().toISOString(),
    eventId: `franchise.application_submitted:${applicationId}`,
    data: { applicationId, city, province: 'Jawa Barat' },
  };
}

async function calls() {
  return (await fetch(`${MOCK}/calls`)).json();
}

async function waitFor(what, test, timeoutMs = 90_000) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const c = await calls();
    if (test(c)) return c;
    if (Date.now() > until) throw new Error(`timed out waiting for ${what}: ${JSON.stringify(c)}`);
    await sleep(1000);
  }
}

function check(condition, message) {
  if (!condition) throw new Error(message);
  console.log(`ok: ${message}`);
}

const ok = application('Bekasi');
check((await deliver(ok)) === 204, 'a signed event is taken (204)');
const after = await waitFor('the notification', (c) => c.notifications.some((n) => n.body.eventId === ok.eventId));
const sent = after.notifications.find((n) => n.body.eventId === ok.eventId);
check(
  JSON.stringify(sent.body) ===
    JSON.stringify({ eventId: ok.eventId, applicationId: ok.data.applicationId, city: 'Bekasi', province: 'Jawa Barat' }),
  'n8n sent the notification with exactly the event, application, city and province',
);
check(sent.workflow === 'hd-franchise-application-submitted', 'n8n named its workflow in X-Workflow');
check(after.refusedTokens === 0 && after.refusedNotifications === 0, 'the machine account and its token were accepted');

check((await deliver(ok)) === 204, 'a repeat of the same event is answered 204');
await sleep(5000);
check((await calls()).notifications.filter((n) => n.body.eventId === ok.eventId).length === 1, 'a repeat is not sent again');

check((await deliver(application('Bekasi'), { secret: 'x'.repeat(40) })) === 401, 'a wrong signature is refused (401)');

// AI-7d: the access request. The mock answers the first try 503, so the AI web's forwarder retries
// the same event (30 s later) and the second run ends well.
const ACCESS_EVENT = process.env.ACCESS_EVENT_ID;
if (!ACCESS_EVENT) throw new Error('ACCESS_EVENT_ID is not set');
const requested = await waitFor('the access request', (c) => c.accessRequests.some((r) => r.body.eventId === ACCESS_EVENT), 180_000);
const access = requested.accessRequests.find((r) => r.body.eventId === ACCESS_EVENT);
check(
  JSON.stringify(access.body) ===
    JSON.stringify({ eventId: ACCESS_EVENT, requesterAccountId: process.env.ACCESS_REQUESTER_ID, group: 'money' }),
  `n8n sent the access request with exactly the ids: ${JSON.stringify(access.body)}`,
);
check(access.workflow === 'hd-ai-access-requested', 'the access request named its workflow in X-Workflow');
check(
  JSON.stringify(requested.accessAttempts.filter((a) => a.eventId === ACCESS_EVENT).map((a) => a.status)) === '[503,200]',
  'a 503 was retried with the same eventId and then went through (200)',
);

// AI-14: a lead of the public form and its overdue mark (CI writes their hd_events rows): n8n sends
// ids and the place only, and each is retried after the first 503.
const LEAD_EVENT = process.env.LEAD_EVENT_ID;
const OVERDUE_EVENT = process.env.LEAD_OVERDUE_EVENT_ID;
if (!LEAD_EVENT || !OVERDUE_EVENT) throw new Error('LEAD_EVENT_ID or LEAD_OVERDUE_EVENT_ID is not set');
const leads = await waitFor('the lead notices', (c) => [LEAD_EVENT, OVERDUE_EVENT].every((id) => c.leadNotices.some((n) => n.body.eventId === id)), 180_000);
const newLead = leads.leadNotices.find((n) => n.body.eventId === LEAD_EVENT);
const overdue = leads.leadNotices.find((n) => n.body.eventId === OVERDUE_EVENT);
check(newLead.body.kind === 'NEW' && newLead.workflow === 'hd-ai-lead-submitted' && !('picAccountId' in newLead.body), 'a new lead went out as kind NEW with its workflow named');
check(overdue.body.kind === 'ESCALATE' && overdue.workflow === 'hd-ai-lead-overdue', 'an overdue lead went out as its level, with its workflow named');
check(overdue.body.province === overdue.body.city, 'an overdue lead that gave no province (a chat) went out with its city in both');
check(
  JSON.stringify(leads.leadAttempts.filter((a) => a.eventId === LEAD_EVENT).map((a) => a.status)) === '[503,200]',
  'a 503 on a lead notice was retried with the same eventId and then went through',
);

// AI-11: a chat handed to CS and its overdue mark (CI writes their hd_events rows): n8n sends the kind, the eventId and the
// conversation id and nothing else, and each is retried after the first 503.
const CS_EVENT = process.env.CS_EVENT_ID;
const CS_OVERDUE_EVENT = process.env.CS_OVERDUE_EVENT_ID;
if (!CS_EVENT || !CS_OVERDUE_EVENT) throw new Error('CS_EVENT_ID or CS_OVERDUE_EVENT_ID is not set');
const chats = await waitFor('the CS notices', (c) => [CS_EVENT, CS_OVERDUE_EVENT].every((id) => c.csNotices.some((n) => n.body.eventId === id)), 180_000);
const handoff = chats.csNotices.find((n) => n.body.eventId === CS_EVENT);
const late = chats.csNotices.find((n) => n.body.eventId === CS_OVERDUE_EVENT);
check(handoff.body.kind === 'NEW' && handoff.workflow === 'hd-ai-cs-handoff', 'a handed-over chat went out as kind NEW with its workflow named');
check(late.body.kind === 'ESCALATE' && late.workflow === 'hd-ai-cs-overdue', 'an overdue chat went out as its level, with its workflow named');
check(
  JSON.stringify(chats.csAttempts.filter((a) => a.eventId === CS_EVENT).map((a) => a.status)) === '[503,200]',
  'a 503 on a CS notice was retried with the same eventId and then went through',
);

// AI-10: the WhatsApp order lookup. The AI web calls n8n's webhook in the request and uses the answer: an
// empty list stays an empty 200, an order comes through whole, and a 503 from hydromart-digital makes the
// workflow fail (a 5xx), never an empty list (the bot must not say "no orders" then).
if (process.env.N8N_URL && process.env.N8N_TOKEN) {
  const lookup = (msisdn) =>
    fetch(`${process.env.N8N_URL}/webhook/hd-wa-order-status`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.N8N_TOKEN}` },
      body: JSON.stringify({ msisdn }),
    });
  const none = await lookup('0800000000');
  check(none.status === 200 && JSON.stringify(await none.json()) === JSON.stringify({ orders: [] }), 'the order lookup answers an empty list as it came');
  const one = await lookup('0800000001');
  const oneBody = await one.json();
  check(one.status === 200 && oneBody.orders?.[0]?.orderNumber === 'HM-20261125-000123', 'the order lookup answers the order list as it came');
  const down = await lookup('0800000503');
  check(down.status >= 500, `a 503 from hydromart-digital makes the lookup fail (${down.status}), not an empty list`);
  const looked = (await calls()).orderLookups;
  check(looked.every((l) => l.workflow === 'hd-wa-order-status') && looked.filter((l) => l.status === 503).length === 2, 'the lookup named its workflow and tried the 503 twice (one retry)');

  // AI-1: the four ordering workflows pass the web AI's body through and HD's business answer back as a 200
  // (any kind, EXPIRED included: the web AI alarms on that itself); a 503 is tried twice and then fails the workflow.
  const order = (call, body) =>
    fetch(`${process.env.N8N_URL}/webhook/hd-wa-order-${call}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.N8N_TOKEN}` },
      body: JSON.stringify(body),
    });
  const asked = {
    catalog: (msisdn) => ({ customer: { msisdn, location: { lat: -6.25, lng: 106.92 } } }),
    quote: (msisdn) => ({ customer: { msisdn }, mode: 'REPEAT' }),
    place: (msisdn) => ({ customer: { msisdn }, mode: 'REPEAT', quoteId: randomUUID(), placeBy: new Date(Date.now() + 120_000).toISOString(), method: 'CASH', expectedTotal: 38000, expectedDelivery: 'ASAP' }),
    cancel: (msisdn) => ({ orderNumber: 'HM-20261224-000001', customer: { msisdn } }),
  };
  for (const [call, body] of Object.entries(asked)) {
    const ok = await order(call, body('0800000001'));
    const okBody = await ok.json().catch(() => null);
    check(ok.status === 200 && typeof okBody?.kind === 'string', `the ${call} workflow answers HD's kind as it came (${okBody?.kind})`);
    const down = await order(call, body('0800000503'));
    check(down.status >= 500, `a 503 from hydromart-digital makes the ${call} workflow fail (${down.status})`);
  }
  const ordered = (await calls()).waOrders;
  for (const call of Object.keys(asked)) {
    const mine = ordered.filter((o) => o.call === call);
    check(mine.length === 3 && mine.every((o) => o.workflow === `hd-wa-order-${call}`) && mine.filter((o) => o.status === 503).length === 2, `the ${call} call named its workflow and tried the 503 twice (one retry)`);
  }
  check(ordered.every((o) => !o.keys.some((k) => ['msisdn', 'name', 'location', 'address', 'landmark'].includes(k))), 'no order call carried personal data at its top level');
}

// AI-9: hydromart-digital counts each person's queue and sends; n8n sends the day and nothing else.
const wibDate = (at) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(at);
const summoned = await waitFor('the morning summary', (c) => c.morningSummaries.length > 0, 150_000);
const morning = summoned.morningSummaries.at(-1);
check(
  [wibDate(new Date()), wibDate(new Date(Date.now() - 180_000))].includes(morning.body?.date) &&
    JSON.stringify(morning.body) === JSON.stringify({ eventId: `morning-summary:${morning.body.date}`, date: morning.body.date }),
  `n8n asked for the morning summary of today in WIB and sent nothing else: ${JSON.stringify(morning.body)}`,
);
check(morning.workflow === 'hd-morning-summary', 'the morning summary named its workflow in X-Workflow');

// HD-18 and HD-15: each reminder kind and the maintenance sweep send their own trigger, today's
// WIB date only (all three schedules fire every minute in the test copy).
const triggered = await waitFor(
  'the reminders and the maintenance sweep',
  (c) => new Set(c.reminders.map((r) => r.body.kind)).size === 3 && c.maintenance.length > 0,
  150_000,
);
check(
  triggered.reminders.every((r) => r.workflow === 'hd-customer-reminders') && triggered.maintenance.every((m) => m.workflow === 'hd-maintenance-due'),
  'the reminders and the maintenance sweep named their workflows in X-Workflow',
);
check(
  triggered.reminders.every((r) => r.body.date === wibDate(new Date()) || r.body.date === wibDate(new Date(Date.now() - 180_000))),
  'each reminder kind was triggered with today in WIB',
);

// Truncation alarm. The AI web alarms once per workflow per 10 minutes, so the two halves run in
// order, never together. First, no kind is truncated: SUBSCRIPTION_TOMORROW answers with no
// truncated field at all and must not throw in the If node, UNPAID_ORDER answers false. After two
// more rounds of calls (every kind, every minute) and a settle, no alarm may name the reminders.
const reminderAlarms = (c) => c.alerts.filter((a) => String(a?.text).includes('Pengingat pelanggan')).map((a) => String(a.text));
const perKind = (c, kind) => c.reminders.filter((r) => r.body.kind === kind).length;
const kinds = ['SUBSCRIPTION_TOMORROW', 'POINTS_EXPIRING', 'UNPAID_ORDER'];
const base = await calls();
const baseline = Object.fromEntries(kinds.map((k) => [k, perKind(base, k)]));
const rounds = await waitFor('two more rounds of reminders', (c) => kinds.every((k) => perKind(c, k) >= baseline[k] + 2), 200_000);
await sleep(20_000);
const quiet = await calls();
check(
  reminderAlarms(rounds).length === 0 && reminderAlarms(quiet).length === 0,
  `no alarm while nothing is truncated, a missing truncated field included: ${reminderAlarms(quiet).join(' | ')}`,
);
// Then POINTS_EXPIRING answers truncated: true, and only its stop node raises the alarm.
await fetch(`${MOCK}/mode`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ truncatedKind: 'POINTS_EXPIRING' }) });
const truncatedAlarm = await waitFor('the truncated-reminder alarm', (c) => reminderAlarms(c).length > 0, 150_000);
check(
  reminderAlarms(truncatedAlarm).every((t) => t.includes('(POINTS_EXPIRING)')),
  `the truncated kind alarmed: ${reminderAlarms(truncatedAlarm).join(' | ')}`,
);

// Only an alarm that arrives after this delivery counts. The AI web holds one alarm per workflow
// per 10 minutes, so on a fresh stack (CI) this is the first one; run again within 10 minutes and
// this step waits out its timeout.
const before = (await calls()).alerts.length;
const failing = application('GAGAL');
check((await deliver(failing)) === 204, 'an event whose notification will fail is still taken (204)');
const alarmed = await waitFor('the alarm', (c) => c.alerts.slice(before).some((a) => String(a?.text).includes('failed') && String(a?.text).includes('Lamaran waralaba baru')));
const alarm = alarmed.alerts.slice(before).find((a) => String(a?.text).includes('failed') && String(a?.text).includes('Lamaran waralaba baru'));
check(String(alarm.text).includes('Lamaran waralaba baru'), `the alarm names the workflow: ${alarm.text}`);
check(alarm.text === alarm.content, 'the alarm carries the same text for Slack and Discord');

// The AI web keeps retrying the failed hand-over on its own sweep (src/instrumentation.ts), in
// the built image, and tells on-call at the third failure: 30 s, then 60 s after the first two.
await waitFor(
  'the stuck-event alarm',
  (c) => c.alerts.some((a) => String(a?.text).includes('have not reached n8n') && String(a?.text).includes(failing.eventId)),
  240_000,
);
check(true, 'the sweep retried the failed hand-over and told on-call at the third try');
console.log('n8n end to end: all checks held');
