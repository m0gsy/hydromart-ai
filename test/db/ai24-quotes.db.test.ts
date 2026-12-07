import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';

import type { PrismaClient } from '@/generated/prisma/client';
import { createProspect, type Ctx } from '@/lib/crm/service';
import { createQuoteDraft, sendQuote, withdrawQuote } from '@/lib/docs/quotes';
import { templateToken } from '@/lib/docs/rules';
import { decideTemplate, retireTemplate, saveTemplate, startTemplate, submitTemplate } from '@/lib/docs/templates';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

// AI-24a on real Postgres: the template road (second person, one APPROVED per kind, frozen words, the claim trigger)
// and the quote road (snapshot frozen at send, history rows, RLS per legal entity). CI is the proof.
const A = randomUUID();
const B = randomUUID();
const ANNA = randomUUID();
const WRITER = { sub: randomUUID(), role: 'MARKETING' };
const BOSS = { sub: randomUUID(), role: 'DIREKTUR' };
const marketing = { read: true, manage: false, stop: false, role: 'MARKETING' };
const direksi = { read: true, manage: true, stop: true, role: 'DIREKTUR' };

describeDb('AI-24a: quote templates and quotes on real Postgres', () => {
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

  const ctx = (over: Partial<Ctx> = {}): Ctx => ({ db: app, legalEntityIds: [A], actor: ANNA, ...over });
  const claim = async (over: Record<string, unknown> = {}) => {
    const c = await app.claim.create({ data: { id: randomUUID(), text: 'Depot buka setiap hari.', category: 'PRODUK', sourceKind: 'DOKUMEN', sourceRef: 'SOP', validFrom: '2026-01-01', createdBy: WRITER.sub, ...over } as never });
    return app.claim.update({ where: { id: c.id }, data: { status: 'APPROVED', approvedBy: BOSS.sub, approvedAt: new Date() } });
  };
  const approveToken = async (id: string) => {
    const v = await app.quoteTemplate.findUniqueOrThrow({ where: { id }, include: { claims: { include: { claim: true } } } });
    return templateToken({ title: v.title, blocks: v.blocks as never, status: v.status, submittedAt: v.submittedAt }, v.claims.map((c) => c.claim));
  };
  /** A template written by WRITER, approved by BOSS. */
  async function approvedTemplate(claimId: string, kind = 'QUOTE') {
    const started = await startTemplate(app, WRITER, marketing, kind);
    if (!started.ok) throw new Error(started.error);
    const blocks = [{ type: 'PARAGRAPH', text: 'Halo calon mitra.' }, { type: 'CLAIM', claimId }];
    expect(await saveTemplate(app, WRITER, marketing, started.id, { title: 'Penawaran paket', blocks })).toMatchObject({ ok: true });
    expect(await submitTemplate(app, WRITER, marketing, started.id)).toMatchObject({ ok: true, done: 'SUBMITTED' });
    expect(await decideTemplate(app, BOSS, direksi, started.id, 'APPROVED', '', await approveToken(started.id))).toMatchObject({ ok: true, done: 'APPROVED' });
    return started.id;
  }
  let phones = 0;
  async function prospect(entity = A, stage: 'PRESENTATION' | 'NEW' = 'PRESENTATION', handover = true) {
    const r = await createProspect(ctx({ legalEntityIds: [entity] }), { legalEntityId: entity, fullName: 'Calon Satu', city: 'Bogor', source: 'FORM_WARALABA', phones: [{ number: `08111${String(++phones).padStart(6, '0')}` }] });
    if (!('prospectId' in r)) throw new Error(JSON.stringify(r));
    await db.superuser.prospect.update({ where: { id: r.prospectId }, data: { stage } });
    if (handover) await db.superuser.prospectusHandover.create({ data: { prospectId: r.prospectId, legalEntityId: entity, handedOn: '2026-11-01', versionLabel: 'v1', sha256: 'a'.repeat(64), receiptRef: 'R-1', status: 'ACTIVE', recordedBy: ANNA } });
    return r.prospectId;
  }

  it('has the tables with FORCE RLS where they hold a legal entity, and the new history kinds', async () => {
    const rows = await db.superuser.$queryRawUnsafe<{ relname: string; rls: boolean; force: boolean }[]>(
      `SELECT relname, relrowsecurity AS rls, relforcerowsecurity AS force FROM pg_class WHERE relname IN ('quotes', 'doc_settings', 'quote_templates') ORDER BY relname`,
    );
    expect(rows).toEqual([
      { relname: 'doc_settings', rls: true, force: true },
      { relname: 'quote_templates', rls: false, force: false },
      { relname: 'quotes', rls: true, force: true },
    ]);
    const kinds = await db.superuser.$queryRawUnsafe<{ e: string }[]>(`SELECT unnest(enum_range(NULL::"HistoryKind"))::text AS e`);
    expect(kinds.map((k) => k.e)).toEqual(expect.arrayContaining(['QUOTE', 'INVOICE', 'UPSELL']));
  });

  it('writes a template by one person and approves it by another; a new approval retires the old one', async () => {
    const c = await claim();
    const first = await approvedTemplate(c.id);
    const row = await app.quoteTemplate.findUniqueOrThrow({ where: { id: first }, include: { claims: true } });
    expect(row).toMatchObject({ status: 'APPROVED', number: 1, approvedBy: BOSS.sub });
    expect(row.claims.map((x) => x.claimId)).toEqual([c.id]);
    // The writer cannot approve their own template.
    const second = await startTemplate(app, WRITER, marketing, 'QUOTE');
    if (!second.ok) throw new Error(second.error);
    expect(await saveTemplate(app, WRITER, marketing, second.id, { title: 'Penawaran paket baru', blocks: [{ type: 'CLAIM', claimId: c.id }] })).toMatchObject({ ok: true });
    await submitTemplate(app, WRITER, marketing, second.id);
    expect(await decideTemplate(app, { sub: WRITER.sub, role: 'DIREKTUR' }, direksi, second.id, 'APPROVED', '', await approveToken(second.id))).toEqual({ ok: false, error: 'SAME_PERSON' });
    expect(await decideTemplate(app, BOSS, direksi, second.id, 'APPROVED', '', 'stale')).toEqual({ ok: false, error: 'STALE' });
    expect(await decideTemplate(app, BOSS, direksi, second.id, 'APPROVED', '', await approveToken(second.id))).toMatchObject({ ok: true });
    expect((await app.quoteTemplate.findUniqueOrThrow({ where: { id: first } })).status).toBe('RETIRED');
    expect((await app.quoteTemplate.findMany({ where: { status: 'APPROVED' } })).map((t) => t.id)).toEqual([second.id]);
  });

  it('keeps one unfinished template per kind and refuses FAQ and button blocks', async () => {
    const a = await startTemplate(app, WRITER, marketing, 'QUOTE');
    expect(a).toMatchObject({ ok: true });
    expect(await startTemplate(app, WRITER, marketing, 'QUOTE')).toEqual({ ok: false, error: 'OPEN_TEMPLATE' });
    expect(await startTemplate(app, WRITER, marketing, 'UPSELL')).toEqual({ ok: false, error: 'BAD_KIND' });
    // The database holds it too: a second open template of the kind is refused even past the service.
    await expect(app.quoteTemplate.create({ data: { kind: 'QUOTE', number: 99, title: 'Lain', blocks: [], createdBy: WRITER.sub } })).rejects.toThrow();
    if (!a.ok) return;
    expect(await saveTemplate(app, WRITER, marketing, a.id, { title: 'x', blocks: [{ type: 'CTA', kind: 'WA' }] })).toEqual({ ok: false, error: 'BAD_BLOCKS' });
    expect(await saveTemplate(app, WRITER, marketing, a.id, { title: 'x', blocks: [{ type: 'PARAGRAPH', text: 'Pasti untung besar.' }] })).toEqual({ ok: false, error: 'BAD_WORDING' });
    expect(await retireTemplate(app, direksi, a.id)).toMatchObject({ ok: true, done: 'RETIRED' });
  });

  const submitted = async (kind: string, figureKeys: string[]) => {
    const started = await startTemplate(app, WRITER, marketing, kind);
    if (!started.ok) throw new Error(started.error);
    await saveTemplate(app, WRITER, marketing, started.id, { title: 'Templat', blocks: figureKeys.map((figureKey) => ({ type: 'FIGURE', figureKey })) });
    expect(await submitTemplate(app, WRITER, marketing, started.id)).toMatchObject({ ok: true });
    return started.id;
  };
  const approveRaw = (id: string) => app.quoteTemplate.update({ where: { id }, data: { status: 'APPROVED', approvedBy: BOSS.sub, approvedAt: new Date() } });

  it('company facts: the trigger lets a template cite one without a clearance, and still asks for it for any other figure, a company key on an old-shape row included', async () => {
    const fact = (figureKey: string, text: string) => claim({ category: 'LAINNYA', sourceKind: 'DOKUMEN', sourceRef: 'Dokumen resmi', text, figureKey });
    await fact('perusahaan.stpw', 'STPW nomor 123/2026.');
    await fact('perusahaan.alamat', 'Alamat terdaftar: Jl. Contoh 1, Bogor.');
    await claim({ category: 'KEMITRAAN', sourceKind: 'ASUMSI_HQ', text: 'Asumsi HQ: pelatihan awal untuk mitra.', figureKey: 'paket.owner.modal' });
    const both = await submitted('QUOTE', ['perusahaan.stpw', 'perusahaan.alamat']);
    expect((await approveRaw(both)).status).toBe('APPROVED');
    const needs = await submitted('PROPOSAL', ['paket.owner.modal']);
    await expect(approveRaw(needs)).rejects.toThrow(/without a legal clearance/);
  });

  it('company facts are identified by shape: an old-shape claim with a company key still needs the clearance', async () => {
    await claim({ category: 'HARGA', sourceKind: 'ASUMSI_HQ', text: 'Asumsi HQ: harga STPW.', figureKey: 'perusahaan.stpw' });
    await expect(approveRaw(await submitted('QUOTE', ['perusahaan.stpw']))).rejects.toThrow(/without a legal clearance/);
  });

  it('holds what the service checks: frozen words, a legal-required claim without clearance, a second person', async () => {
    const figure = await claim({ category: 'KEMITRAAN', sourceKind: 'ASUMSI_HQ', text: 'Asumsi HQ: pelatihan awal untuk mitra.', figureKey: 'paket.owner.modal' });
    const started = await startTemplate(app, WRITER, marketing, 'PROPOSAL');
    if (!started.ok) throw new Error(started.error);
    await saveTemplate(app, WRITER, marketing, started.id, { title: 'Proposal', blocks: [{ type: 'FIGURE', figureKey: 'paket.owner.modal' }] });
    expect(await submitTemplate(app, WRITER, marketing, started.id)).toMatchObject({ ok: true });
    // The service refuses before the trigger would (no clearance recorded).
    expect(await decideTemplate(app, BOSS, direksi, started.id, 'APPROVED', '', await approveToken(started.id))).toEqual({ ok: false, error: 'NOT_CLEARED' });
    // The trigger holds the same when a writer goes round the service.
    await expect(app.quoteTemplate.update({ where: { id: started.id }, data: { status: 'APPROVED', approvedBy: BOSS.sub, approvedAt: new Date() } })).rejects.toThrow(/without a legal clearance/);
    await expect(app.quoteTemplate.update({ where: { id: started.id }, data: { blocks: [{ type: 'PARAGRAPH', text: 'Lain.' }] } })).rejects.toThrow(/keeps its words/);
    // Erasing the authors in the same statement does not get the writer past the second-person rule.
    await expect(app.quoteTemplate.update({ where: { id: started.id }, data: { status: 'APPROVED', approvedBy: WRITER.sub, approvedAt: new Date(), lastEditedBy: null, submittedBy: null } })).rejects.toThrow();
    await expect(app.quoteTemplate.update({ where: { id: started.id }, data: { status: 'APPROVED', approvedBy: WRITER.sub, approvedAt: new Date() } })).rejects.toThrow();
    const review = await app.legalReview.create({ data: { reviewerName: 'Dr. Contoh', docRef: 'Opini 12/2026', reviewedOn: '2026-01-15', scopeNote: 'Klaim kemitraan', recordedBy: BOSS.sub } });
    await app.legalReviewItem.create({ data: { reviewId: review.id, claimId: figure.id, outcome: 'CLEARED' } });
    expect(await decideTemplate(app, BOSS, direksi, started.id, 'APPROVED', '', await approveToken(started.id))).toMatchObject({ ok: true });
    await expect(app.quoteTemplateClaim.deleteMany({ where: { templateId: started.id } })).rejects.toThrow(/cannot change/);
  });

  it('makes a draft, sends it with a frozen snapshot and a history row, and withdraws it', async () => {
    const c = await claim();
    await approvedTemplate(c.id);
    const p = await prospect();
    const draft = await createQuoteDraft(ctx(), { prospectId: p, kind: 'QUOTE', note: 'Terima kasih sudah berdiskusi.' });
    if (!draft.ok) throw new Error(draft.error);
    const d = await withLegalEntities(app, [A], (tx) => tx.quote.findUniqueOrThrow({ where: { id: draft.id } }));
    expect(d).toMatchObject({ status: 'DRAFT', prospectusVersionLabel: 'v1', earliestSignOn: '2026-11-15', templateNumber: 1 });
    expect(d.claimIds).toEqual([c.id]);
    expect(d.snapshotSha256).toMatch(/^[0-9a-f]{64}$/);
    // A history row only when it is sent.
    expect(await db.superuser.prospectHistory.count({ where: { kind: 'QUOTE' } })).toBe(0);
    expect(await sendQuote(ctx(), draft.id, 10)).toEqual({ ok: false, error: 'BAD_DAYS' });
    expect(await sendQuote(ctx(), draft.id, 14)).toEqual({ ok: true, done: 'SENT', id: draft.id });
    expect(await sendQuote(ctx(), draft.id, 14)).toEqual({ ok: false, error: 'WRONG_STATE' });
    const sent = await withLegalEntities(app, [A], (tx) => tx.quote.findUniqueOrThrow({ where: { id: draft.id } }));
    expect(sent).toMatchObject({ status: 'SENT', sentBy: ANNA, sentVia: 'LINK' });
    expect(sent.sentAt).not.toBeNull();
    const rows = await db.superuser.prospectHistory.findMany({ where: { kind: 'QUOTE' } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ toValue: 'SENT', byAccountId: ANNA });
    expect(rows[0]!.note).toContain(sent.snapshotSha256.slice(0, 12));
    // Frozen: the snapshot, the hash and the days cannot change after send, the status road is closed.
    await expect(withLegalEntities(app, [A], (tx) => tx.quote.update({ where: { id: draft.id }, data: { snapshot: [] } }))).rejects.toThrow(/keeps its snapshot/);
    await expect(withLegalEntities(app, [A], (tx) => tx.quote.update({ where: { id: draft.id }, data: { validUntil: '2030-01-01' } }))).rejects.toThrow(/keeps its snapshot/);
    expect(await withdrawQuote(ctx(), draft.id, '  ')).toEqual({ ok: false, error: 'NOTE_REQUIRED' });
    expect(await withdrawQuote(ctx(), draft.id, 'Diganti dengan proposal.')).toMatchObject({ ok: true, done: 'WITHDRAWN' });
    expect(await db.superuser.prospectHistory.count({ where: { kind: 'QUOTE' } })).toBe(2);
    expect(await withdrawQuote(ctx(), draft.id, 'Lagi.')).toEqual({ ok: false, error: 'WRONG_STATE' });
    await expect(withLegalEntities(app, [A], (tx) => tx.quote.update({ where: { id: draft.id }, data: { status: 'SENT' } }))).rejects.toThrow();
  });

  it('refuses by stage, by a missing handover, with no template, when a claim is withdrawn, and when off', async () => {
    const c = await claim();
    expect(await createQuoteDraft(ctx(), { prospectId: await prospect(), kind: 'QUOTE' })).toEqual({ ok: false, error: 'NO_TEMPLATE' });
    await approvedTemplate(c.id);
    expect(await createQuoteDraft(ctx(), { prospectId: await prospect(A, 'NEW'), kind: 'QUOTE' })).toEqual({ ok: false, error: 'STAGE' });
    expect(await createQuoteDraft(ctx(), { prospectId: await prospect(A, 'PRESENTATION', false), kind: 'QUOTE' })).toEqual({ ok: false, error: 'NO_ACTIVE_PROSPECTUS' });
    expect(await createQuoteDraft(ctx(), { prospectId: await prospect(), kind: 'QUOTE', note: 'Sampai 5 hari.' })).toEqual({ ok: false, error: 'BAD_NOTE' });
    const p = await prospect();
    const draft = await createQuoteDraft(ctx(), { prospectId: p, kind: 'QUOTE' });
    if (!draft.ok) throw new Error(draft.error);
    // The claim is withdrawn before send: the send resolves again and refuses.
    await db.superuser.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
      await tx.$executeRawUnsafe(`UPDATE claims SET status = 'WITHDRAWN', withdrawn_at = now(), withdrawn_by = '${BOSS.sub}', withdraw_reason = 'salah' WHERE id = '${c.id}'`);
      await tx.$executeRawUnsafe('SET LOCAL session_replication_role = DEFAULT');
    });
    expect(await sendQuote(ctx(), draft.id, 14)).toEqual({ ok: false, error: 'CLAIM_NOT_VALID' });
    process.env.QUOTES_ENABLED = '';
    expect(await createQuoteDraft(ctx(), { prospectId: p, kind: 'QUOTE' })).toEqual({ ok: false, error: 'OFF' });
    expect(await sendQuote(ctx(), draft.id, 14)).toEqual({ ok: false, error: 'OFF' });
  });

  it('shows a quote only to its own legal entity, and nothing outside a scope', async () => {
    const c = await claim();
    await approvedTemplate(c.id);
    const p = await prospect();
    const draft = await createQuoteDraft(ctx(), { prospectId: p, kind: 'QUOTE' });
    expect(draft).toMatchObject({ ok: true });
    const seen = (ids: string[]) => withLegalEntities(app, ids, (tx) => tx.quote.count());
    expect(await seen([A])).toBe(1);
    expect(await seen([B])).toBe(0);
    expect(await seen([])).toBe(0);
    expect(await createQuoteDraft(ctx({ legalEntityIds: [B] }), { prospectId: p, kind: 'QUOTE' })).toEqual({ ok: false, error: 'NO_PROSPECT' });
    // doc_settings: the same isolation, and a row of another entity cannot be written.
    await withLegalEntities(app, [A], (tx) => tx.docSettings.create({ data: { legalEntityId: A, updatedBy: ANNA } }));
    expect(await withLegalEntities(app, [B], (tx) => tx.docSettings.count())).toBe(0);
    await expect(withLegalEntities(app, [A], (tx) => tx.docSettings.create({ data: { legalEntityId: B, updatedBy: ANNA } }))).rejects.toThrow();
    await expect(withLegalEntities(app, [B], (tx) => tx.docSettings.update({ where: { legalEntityId: A }, data: { quoteValidDays: 10 } }))).rejects.toThrow();
  });

  it('refuses a row naming another entity\'s prospect (composite foreign key) and goes with the prospect', async () => {
    const c = await claim();
    const t = await approvedTemplate(c.id);
    const p = await prospect();
    await expect(
      withLegalEntities(app, [A, B], (tx) =>
        tx.quote.create({
          data: { prospectId: p, legalEntityId: B, kind: 'QUOTE', templateId: t, templateNumber: 1, prospectusVersionLabel: 'v1', handoverId: randomUUID(), snapshot: [], claimIds: [], snapshotSha256: 'a'.repeat(64), earliestSignOn: '2026-11-15', validUntil: '2026-12-15', createdBy: ANNA },
        }),
      ),
    ).rejects.toThrow();
    expect(await createQuoteDraft(ctx(), { prospectId: p, kind: 'QUOTE' })).toMatchObject({ ok: true });
    await db.superuser.prospect.delete({ where: { id: p } });
    expect(await db.superuser.quote.count()).toBe(0);
  });
});
