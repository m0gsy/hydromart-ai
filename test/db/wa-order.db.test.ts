import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { waConfig } from '@/lib/wa/config';
import { dropDraft, keepIds, orderTap, purgeDrafts, startOrder, type OrderCtx } from '@/lib/wa/order-flow';
import { tapId } from '@/lib/wa/order-wa';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

// AI-1 on real Postgres: the draft columns and their CHECK (the migration), the pay-tap claim (two taps at once
// place one order), and the emptying of the draft's messages, all through the app's role under row-level security.
const { callWaOrder } = vi.hoisted(() => ({ callWaOrder: vi.fn() }));
vi.mock('@/lib/wa/orders-client', () => ({ callWaOrder, lookupOrders: vi.fn() }));

const A = randomUUID();
const ADMIN = randomUUID();
const cfg = waConfig({
  WA2_ENABLED: 'true',
  WA2_ACCESS_TOKEN: 'A'.repeat(40),
  WA2_APP_SECRET: 's'.repeat(40),
  WA2_VERIFY_TOKEN: 'v'.repeat(40),
  WA2_PHONE_NUMBER_ID: '555666777',
  WA2_WABA_ID: '100200300',
  WA2_GRAPH_VERSION: 'v21.0',
  WA2_LEGAL_ENTITY_ID: A,
});
if (!cfg.ready) throw new Error('test config');

let db: FreshDatabase;
let conversationId: string;
let contactId: string;
const quote = {
  kind: 'QUOTE',
  depot: { name: 'Depot Uji' },
  items: [{ productId: 'p1', name: 'Galon 19L', quantity: 2, unitPrice: 19000, lineTotal: 38000 }],
  deliveryFee: 0,
  discount: 0,
  total: 38000,
  delivery: { kind: 'ASAP' },
  expectedDelivery: 'ASAP',
  methods: ['CASH'],
  address: { line: 'Jl. Uji 1', landmark: null },
  openOrders: { count: 0, latest: null },
  consent: { text: 'Setuju.', stopped: false },
};
const ctx = (now = new Date()): OrderCtx => ({
  deps: { db: db.app, cfg, n8n: { origin: 'http://n8n:5678', token: 't'.repeat(40) } },
  scope: (work) => withLegalEntities(db.app, [A], work),
  conversationId,
  legalEntityId: A,
  contactId,
  phone: '6281200000201',
  name: null,
  messageId: randomUUID(),
  now,
  hourAgo: new Date(now.getTime() - 3_600_000),
  web: 'https://hydromart-digital.com',
});
const session = () => withLegalEntities(db.app, [A], (tx) => tx.waMenuSession.findUnique({ where: { conversationId } }));
const message = (body: string) =>
  withLegalEntities(db.app, [A], (tx) => tx.waMessage.create({ data: { legalEntityId: A, conversationId, direction: 'OUT', sender: 'BOT', kind: 'TEXT', body, status: 'QUEUED', monthKey: '2026-12' }, select: { id: true } }));
const bodyOf = (id: string) => withLegalEntities(db.app, [A], async (tx) => (await tx.waMessage.findUnique({ where: { id }, select: { body: true } }))?.body);

describeDb('number 2: the WhatsApp order draft on real Postgres', () => {
  beforeAll(async () => {
    db = await freshDatabase();
  }, 180_000);
  afterAll(async () => db?.drop());
  beforeEach(async () => {
    vi.clearAllMocks();
    await db.superuser.$executeRawUnsafe('TRUNCATE wa_contacts, wa_caps, wa_cost_counters CASCADE');
    await db.superuser.waCap.create({ data: { category: 'SERVICE', monthlyMessages: 100, updatedBy: ADMIN } });
    const contact = await withLegalEntities(db.app, [A], (tx) => tx.waContact.create({ data: { legalEntityId: A, phone: '6281200000201' } }));
    contactId = contact.id;
    conversationId = (await withLegalEntities(db.app, [A], (tx) => tx.waConversation.create({ data: { legalEntityId: A, contactId, windowUntil: new Date(Date.now() + 86_400_000) } }))).id;
  });

  it('refuses a draft state the code does not know', async () => {
    callWaOrder.mockResolvedValueOnce(quote);
    await startOrder(ctx());
    await expect(db.superuser.$executeRawUnsafe(`UPDATE wa_menu_sessions SET order_draft_state = 'MAYBE' WHERE conversation_id = '${conversationId}'`)).rejects.toThrow(/order_draft_state_check/);
  });

  it('places one order for two taps at once, and empties the summary once it is placed', async () => {
    callWaOrder.mockResolvedValueOnce(quote);
    await startOrder(ctx());
    const summary = await message('Ringkasan pesanan, Jl. Uji 1');
    await keepIds((work) => withLegalEntities(db.app, [A], work), conversationId, [summary.id]);
    const quoteId = (await session())!.orderQuoteId!;
    callWaOrder.mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 200));
      return { kind: 'PLACED', orderNumber: 'HM-20261224-000001', trackingToken: 'a'.repeat(32), method: 'CASH', total: 38000, updates: 'RECORDED' };
    });
    const now = new Date();
    const replies = await Promise.all([orderTap(ctx(now), tapId.pay(quoteId, 'CASH', 0)), orderTap(ctx(now), tapId.pay(quoteId, 'CASH', 0))]);
    expect(callWaOrder.mock.calls.filter((c) => c[1] === 'place')).toHaveLength(1);
    expect(replies.filter((r) => typeof r === 'string' && r.includes('tercatat, menunggu depot'))).toHaveLength(1);
    expect(await session()).toMatchObject({ orderDraftState: 'PLACED', orderDraft: { orderNumber: 'HM-20261224-000001', method: 'CASH' }, orderQuoteId: quoteId });
    expect(await bodyOf(summary.id)).toBeNull();
  });

  it('a CS claim drops the draft; the sweep empties an expired one', async () => {
    callWaOrder.mockResolvedValueOnce(quote);
    await startOrder(ctx());
    const summary = await message('Ringkasan pesanan, Jl. Uji 1');
    await keepIds((work) => withLegalEntities(db.app, [A], work), conversationId, [summary.id]);
    await withLegalEntities(db.app, [A], (tx) => dropDraft(tx, conversationId));
    expect(await session()).toMatchObject({ orderDraft: null, orderDraftState: null, orderQuoteId: null });
    expect(await bodyOf(summary.id)).toBeNull();

    callWaOrder.mockResolvedValueOnce(quote);
    await startOrder(ctx());
    const second = await message('Ringkasan kedua');
    await keepIds((work) => withLegalEntities(db.app, [A], work), conversationId, [second.id]);
    expect(await purgeDrafts({ db: db.app, cfg, now: () => new Date() })).toBe(0);
    expect(await purgeDrafts({ db: db.app, cfg, now: () => new Date(Date.now() + 16 * 60_000) })).toBe(1);
    expect(await session()).toMatchObject({ orderDraft: null, orderDraftState: null });
    expect(await bodyOf(second.id)).toBeNull();
  });
});
