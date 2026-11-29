import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';

import type { PrismaClient } from '@/generated/prisma/client';
import { createProspect, type Ctx } from '@/lib/crm/service';
import { eligiblePartners, whyNotEligible } from '@/lib/upsell/eligible';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

// AI-28 on real Postgres: the ONE eligibility query (src/lib/upsell/eligible.ts) reads the right tables with the right
// joins, and row level security keeps another legal entity's partners out. The rules themselves are unit tested. CI is the proof.
const A = randomUUID();
const B = randomUUID();
const ANNA = randomUUID();
const NOW = new Date();
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

describeDb('AI-28: eligible active partners on real Postgres', () => {
  let db: FreshDatabase;
  let app: PrismaClient;
  beforeAll(async () => {
    db = await freshDatabase();
    app = db.app;
  }, 180_000);
  afterAll(async () => {
    await db?.drop();
  });
  beforeEach(async () => {
    await db.superuser.$executeRawUnsafe('TRUNCATE prospects, crm_legal_entities, wa_optouts, doc_reminders, depot_hold_states, finance_flags CASCADE');
  });

  const ctx = (entity = A): Ctx => ({ db: app, legalEntityIds: [entity], actor: ANNA });
  let n = 0;
  /** An ONBOARDING partner, 100 days live, with a consented primary number that tapped Boleh. */
  async function partner(entity = A, over: { marketing?: boolean | null; onboardedDaysAgo?: number } = {}) {
    n += 1;
    const r = await createProspect(ctx(entity), { legalEntityId: entity, fullName: `Mitra ${n}`, city: 'Bogor', source: 'FORM_WARALABA', phones: [{ number: `08122${String(n).padStart(6, '0')}` }] });
    if (!('prospectId' in r)) throw new Error(JSON.stringify(r));
    const depotId = randomUUID();
    await db.superuser.prospect.update({ where: { id: r.prospectId }, data: { stage: 'ONBOARDING', onboardedDepotId: depotId, onboardedDepotCode: `D-${n}`, onboardedAt: daysAgo(over.onboardedDaysAgo ?? 100) } });
    await db.superuser.prospectPhone.updateMany({ where: { prospectId: r.prospectId }, data: { isPrimary: true, consent: true, withdrawnAt: null } });
    const phone = (await db.superuser.prospectPhone.findFirstOrThrow({ where: { prospectId: r.prospectId } })).e164.replace(/^\+/, '');
    if (over.marketing !== null) await db.superuser.waOptout.create({ data: { legalEntityId: entity, phone, purpose: 'MARKETING', granted: over.marketing ?? true, source: 'BUTTON', recordedAt: daysAgo(95) } });
    return { id: r.prospectId, depotId, phone };
  }
  const ids = async (entity = A) => (await eligiblePartners(app, [entity], NOW)).partners.map((p) => p.id);

  it('lists a partner who ticks every box, and only inside the caller entity', async () => {
    const p = await partner();
    await partner(B);
    expect(await ids()).toEqual([p.id]);
  });
  it('drops a partner who never tapped Boleh, whose latest MARKETING row is a revoke, or who is too new', async () => {
    await partner(A, { marketing: null });
    await partner(A, { marketing: false });
    await partner(A, { onboardedDaysAgo: 30 });
    expect(await ids()).toEqual([]);
  });
  it('drops a STOP of the last 180 days even after a later Boleh', async () => {
    const p = await partner();
    await db.superuser.waOptout.create({ data: { legalEntityId: A, phone: p.phone, purpose: 'UTILITY', granted: false, source: 'KEYWORD', recordedAt: daysAgo(40) } });
    await db.superuser.waOptout.create({ data: { legalEntityId: A, phone: p.phone, purpose: 'MARKETING', granted: true, source: 'BUTTON', recordedAt: daysAgo(10) } });
    expect(await ids()).toEqual([]);
  });
  it('drops a depot on hold, one with an open finance flag, and one with a late partner-bill reminder', async () => {
    const hold = await partner();
    const flag = await partner();
    const late = await partner();
    await db.superuser.depotHoldState.create({ data: { depotId: hold.depotId, status: 'ACTIVE', changedAt: daysAgo(1) } });
    await db.superuser.financeFlag.create({ data: { depotId: flag.depotId, rule: 'LARGE_SHORTFALL', period: '2026-11', severity: 'HIGH', detail: {} } });
    await db.superuser.docReminder.create({ data: { legalEntityId: A, source: 'PARTNER_BILL', refId: randomUUID(), kind: 'LATE7', dueDay: '2026-11-20', prospectId: late.id, status: 'SENT' } });
    expect(await ids()).toEqual([]);
  });
  /** A SENT quote with every clock pinned (rows would take the DB clock). Triggers are off for the insert only. */
  async function offer(prospectId: string, sentDaysAgo: number, opens: number) {
    // One open template per kind (quote_templates_one_open): made once, reused by every fixture.
    const tpl = (await db.superuser.quoteTemplate.findFirst({ where: { kind: 'UPSELL' } })) ?? (await db.superuser.quoteTemplate.create({ data: { kind: 'UPSELL', number: 1, title: 'Tambah depot', blocks: [], createdBy: ANNA, lastEditedBy: ANNA } }));
    const at = daysAgo(sentDaysAgo);
    return db.superuser.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
      return tx.quote.create({ data: { prospectId, legalEntityId: A, kind: 'UPSELL', status: 'SENT', sentBy: ANNA, templateId: tpl.id, templateNumber: tpl.number, prospectusVersionLabel: 'v1', handoverId: randomUUID(), snapshot: [], claimIds: [], snapshotSha256: 'a'.repeat(64), earliestSignOn: '2026-01-01', validUntil: '2099-01-01', sentAt: at, createdAt: at, createdBy: ANNA, openCount: opens, firstOpenedAt: opens ? at : null, lastOpenedAt: opens ? at : null } });
    });
  }
  it('allows one offer per 90 days (lastOfferAt), counting from the day it was sent', async () => {
    const recent = await partner();
    const old = await partner();
    await offer(recent.id, 89, 1);
    await offer(old.id, 91, 1);
    expect(await ids()).toEqual([old.id]);
  });
  it('keeps quiet for 180 days after two offers that were never opened, not after one', async () => {
    const two = await partner();
    const one = await partner();
    await offer(two.id, 200, 0);
    await offer(two.id, 120, 0);
    await offer(one.id, 120, 0);
    expect(await ids()).toEqual([one.id]);
  });
  it('drops a partner with an ISSUED invoice past its due day', async () => {
    const late = await partner();
    const fine = await partner();
    await db.superuser.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
      await tx.invoice.create({ data: { legalEntityId: A, prospectId: late.id, kind: 'BOOKING_FEE', status: 'ISSUED', number: 'HKP/INV/2025/00001', billToName: 'Mitra', billToCity: 'Bogor', subtotalIdr: 100000n, totalIdr: 100000n, prospectusVersionLabel: 'v1', handoverId: randomUUID(), dueOn: '2026-01-01', issueDate: '2025-12-20', issuedBy: randomUUID(), issuedAt: daysAgo(300), accountId: randomUUID(), bankName: 'BCA', accountNumber: '1234567890', accountHolder: 'PT Hydromart', sellerName: 'PT Hydromart', snapshotSha256: 'b'.repeat(64), createdBy: ANNA, createdAt: daysAgo(300) } });
    });
    expect(await ids()).toEqual([fine.id]);
  });
  it('does not count the sent quote against itself in the send-time re-check', async () => {
    const p = await partner();
    const q = await offer(p.id, 1, 0);
    const why = (except?: string) => withLegalEntities(app, [A], (tx) => whyNotEligible(tx, p.id, NOW, except));
    expect(await why()).toBe('RECENT_OFFER');
    expect(await why(q.id)).toBeNull();
  });
  it('whyNotEligible answers for one prospect inside a transaction', async () => {
    const p = await partner();
    const why = (id: string) => withLegalEntities(app, [A], (tx) => whyNotEligible(tx, id, NOW));
    expect(await why(p.id)).toBeNull();
    await db.superuser.depotHoldState.create({ data: { depotId: p.depotId, status: 'ACTIVE', changedAt: daysAgo(1) } });
    expect(await why(p.id)).toBe('HOLD');
  });
});
