import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';

import type { PrismaClient } from '@/generated/prisma/client';
import { createProspect, type Ctx } from '@/lib/crm/service';
import { signToken } from '@/lib/docs/link';
import { acceptQuote, expireQuotes, openQuote, purgeQuotes } from '@/lib/docs/public';
import { createQuoteDraft, sendQuote } from '@/lib/docs/quotes';
import { templateToken } from '@/lib/docs/rules';
import { decideTemplate, saveTemplate, startTemplate, submitTemplate } from '@/lib/docs/templates';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

// AI-24b on real Postgres: the receipt is frozen once accepted, the public lookup finds the entity of an id (and nothing
// else), the expiry sweep and the retention purge. CI is the proof.
const A = randomUUID();
const ANNA = randomUUID();
const WRITER = { sub: randomUUID(), role: 'MARKETING' };
const BOSS = { sub: randomUUID(), role: 'DIREKTUR' };
const marketing = { read: true, manage: false, stop: false, role: 'MARKETING' };
const direksi = { read: true, manage: true, stop: true, role: 'DIREKTUR' };
const ENV = { DOC_LINKS_MODE: 'on', DOC_LINK_SECRET: 's'.repeat(40) };

describeDb('AI-24b: document links on real Postgres', () => {
  let db: FreshDatabase;
  let app: PrismaClient;
  beforeAll(async () => {
    process.env.QUOTES_ENABLED = 'true';
    db = await freshDatabase();
    app = db.app;
  }, 180_000);
  afterAll(async () => {
    delete process.env.QUOTES_ENABLED;
    await db?.drop();
  });
  beforeEach(async () => {
    process.env.QUOTES_ENABLED = 'true';
    await db.superuser.$executeRawUnsafe('TRUNCATE prospects, crm_legal_entities, quotes, quote_template_claims, quote_templates CASCADE');
    await db.superuser.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
      for (const table of ['site_version_claims', 'legal_review_items', 'legal_reviews', 'content_claims', 'claim_events', 'claims']) await tx.$executeRawUnsafe(`DELETE FROM ${table}`);
      await tx.$executeRawUnsafe('SET LOCAL session_replication_role = DEFAULT');
    });
  });

  const ctx = (entity = A): Ctx => ({ db: app, legalEntityIds: [entity], actor: ANNA });
  /** An approved template with one claim, a prospect with handover and phone, and a SENT quote; returns its id and the phone's last four. */
  async function sent(entity = A) {
    const c = await app.claim.create({ data: { id: randomUUID(), text: 'Depot buka setiap hari.', category: 'PRODUK', sourceKind: 'DOKUMEN', sourceRef: 'SOP', validFrom: '2026-01-01', createdBy: WRITER.sub } as never });
    await app.claim.update({ where: { id: c.id }, data: { status: 'APPROVED', approvedBy: BOSS.sub, approvedAt: new Date() } });
    const t = await startTemplate(app, WRITER, marketing, 'QUOTE');
    if (!t.ok) throw new Error(t.error);
    await saveTemplate(app, WRITER, marketing, t.id, { title: 'Penawaran paket', blocks: [{ type: 'PARAGRAPH', text: 'Halo calon mitra.' }, { type: 'CLAIM', claimId: c.id }] });
    await submitTemplate(app, WRITER, marketing, t.id);
    const v = await app.quoteTemplate.findUniqueOrThrow({ where: { id: t.id }, include: { claims: { include: { claim: true } } } });
    const token = templateToken({ title: v.title, blocks: v.blocks as never, status: v.status, submittedAt: v.submittedAt }, v.claims.map((x) => x.claim));
    expect(await decideTemplate(app, BOSS, direksi, t.id, 'APPROVED', '', token)).toMatchObject({ ok: true });
    const r = await createProspect(ctx(entity), { legalEntityId: entity, fullName: 'Calon Satu', city: 'Bogor', source: 'FORM_WARALABA', phones: [{ number: '081110000042' }] });
    if (!('prospectId' in r)) throw new Error(JSON.stringify(r));
    await db.superuser.prospect.update({ where: { id: r.prospectId }, data: { stage: 'PRESENTATION' } });
    await db.superuser.prospectusHandover.create({ data: { prospectId: r.prospectId, legalEntityId: entity, handedOn: '2026-11-01', versionLabel: 'v1', sha256: 'a'.repeat(64), receiptRef: 'R-1', status: 'ACTIVE', recordedBy: ANNA } });
    const draft = await createQuoteDraft(ctx(entity), { prospectId: r.prospectId, kind: 'QUOTE' });
    if (!draft.ok) throw new Error(draft.error);
    expect(await sendQuote(ctx(entity), draft.id, 14)).toMatchObject({ ok: true });
    return draft.id;
  }

  it('opens, accepts and freezes the receipt (the database refuses any later change of it)', async () => {
    const id = await sent();
    const token = signToken(id, 1, ENV)!;
    const now = new Date();
    expect((await openQuote(app, token, now, true, ENV)).kind).toBe('OK');
    expect(await acceptQuote(app, token, 'Budi Santoso', '0042', now, ENV)).toBe('OK');
    const q = await db.superuser.quote.findUniqueOrThrow({ where: { id } });
    expect(q).toMatchObject({ status: 'ACCEPTED', acceptedName: 'Budi Santoso', openCount: 1 });
    for (const set of [`accepted_name = 'Lain'`, `accepted_at = now()`, `sent_via = 'WHATSAPP'`, `created_by = '${randomUUID()}'`]) {
      await expect(db.superuser.$executeRawUnsafe(`UPDATE quotes SET ${set} WHERE id = '${id}'`)).rejects.toThrow(/keeps its receipt/);
    }
    // still allowed after acceptance: a withdrawal, which keeps the receipt
    await db.superuser.$executeRawUnsafe(`UPDATE quotes SET status = 'WITHDRAWN', withdrawn_at = now(), withdraw_reason = 'uji' WHERE id = '${id}'`);
    await expect(db.superuser.$executeRawUnsafe(`UPDATE quotes SET accepted_name = 'Lain' WHERE id = '${id}'`)).rejects.toThrow(/keeps its receipt/);
  });

  it('locks the link after five wrong tries', async () => {
    const id = await sent();
    const token = signToken(id, 1, ENV)!;
    const now = new Date();
    for (let i = 0; i < 4; i++) expect(await acceptQuote(app, token, 'Budi Santoso', '9999', now, ENV)).toBe('WRONG');
    expect(await acceptQuote(app, token, 'Budi Santoso', '9999', now, ENV)).toBe('LOCKED');
    expect((await openQuote(app, token, now, true, ENV)).kind).toBe('GONE');
  });

  it('quote_entity finds the entity of an id only, and the rows stay behind RLS', async () => {
    const id = await sent();
    const [row] = await app.$queryRaw<{ e: string | null }[]>`SELECT quote_entity(${id}::uuid)::text AS e`;
    expect(row?.e).toBe(A);
    const [none] = await app.$queryRaw<{ e: string | null }[]>`SELECT quote_entity(${randomUUID()}::uuid)::text AS e`;
    expect(none?.e).toBeNull();
    expect(await app.quote.count()).toBe(0); // outside withLegalEntities
    expect((await openQuote(app, signToken(id, 2, ENV)!, new Date(), true, ENV)).kind).toBe('GONE'); // wrong version
  });

  it('expires a SENT quote past its validity, and purges one 24 months past it', async () => {
    const id = await sent();
    expect(await expireQuotes(app, new Date())).toBe(0);
    expect(await expireQuotes(app, new Date(Date.now() + 40 * 86_400_000))).toBe(1);
    expect((await db.superuser.quote.findUniqueOrThrow({ where: { id } })).status).toBe('EXPIRED');
    expect(await purgeQuotes(app)).toBe(0);
    await db.superuser.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica'); // the guard would refuse a change of a sent quote's day
      await tx.$executeRawUnsafe(`UPDATE quotes SET valid_until = '2020-01-01' WHERE id = '${id}'`);
    });
    expect(await purgeQuotes(app)).toBe(1);
    expect(await db.superuser.quote.count()).toBe(0);
  });

  it('the no-news purge counts an accepted quote as contact from the person, not an opened link', async () => {
    const aged = async (id: string) => {
      await db.superuser.$executeRawUnsafe(`UPDATE prospects SET created_at = now() - interval '13 months' WHERE id = '${id}'`);
      await db.superuser.$executeRawUnsafe(`UPDATE prospect_phones SET consent = true, consent_at = now() - interval '13 months', withdrawn_at = NULL WHERE prospect_id = '${id}'`);
    };
    const month = (n: number) => new Date(Date.now() - n * 31 * 86_400_000);
    const accepted = await sent();
    const acceptedPid = (await db.superuser.quote.findUniqueOrThrow({ where: { id: accepted } })).prospectId;
    expect(await acceptQuote(app, signToken(accepted, 1, ENV)!, 'Budi Santoso', '0042', month(2), ENV)).toBe('OK');
    await aged(acceptedPid);
    expect((await app.$queryRawUnsafe<{ n: number }[]>('SELECT crm_purge_expired() AS n'))[0]!.n).toBe(0);
    expect(await db.superuser.prospect.count({ where: { id: acceptedPid } })).toBe(1);
    expect(await db.superuser.quote.count({ where: { id: accepted } })).toBe(1);
    // the same, but the link was only opened, never accepted: the prospect goes and the quote with it
    await db.superuser.$executeRawUnsafe('TRUNCATE prospects CASCADE');
    const opened = await sent();
    const openedPid = (await db.superuser.quote.findUniqueOrThrow({ where: { id: opened } })).prospectId;
    expect((await openQuote(app, signToken(opened, 1, ENV)!, month(1), true, ENV)).kind).toBe('OK');
    await aged(openedPid);
    expect((await app.$queryRawUnsafe<{ n: number }[]>('SELECT crm_purge_expired() AS n'))[0]!.n).toBe(1);
    expect(await db.superuser.prospect.count({ where: { id: openedPid } })).toBe(0);
  });
});
