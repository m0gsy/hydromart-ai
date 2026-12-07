import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';

import type { PrismaClient } from '@/generated/prisma/client';
import { setEndDay, withdrawClaim } from '@/lib/claims/service';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

// AI-15 PR-A1 on real Postgres, as the app's role: official figures (one approved claim per key per day),
// the prospectus version register, the legal review tables (append only, approved claims only) and the
// SQL twin of legalState. Every APPROVED row is reached through the real path (a DRAFT, then an update).
// CI is the proof.
const WRITER = randomUUID();
const BOSS = randomUUID();
const SHA = 'b'.repeat(64);

describeDb('AI-15: the full claims registry on real Postgres', () => {
  let db: FreshDatabase;
  let app: PrismaClient;
  beforeAll(async () => {
    db = await freshDatabase();
    app = db.app;
  }, 180_000);
  afterAll(async () => db?.drop());
  beforeEach(async () => {
    await db.superuser.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
      for (const table of ['legal_review_items', 'legal_reviews', 'content_claims', 'content_items', 'claim_events', 'claims', 'prospectus_versions']) await tx.$executeRawUnsafe(`DELETE FROM ${table}`);
    });
  });

  const version = (over: Record<string, unknown> = {}) => app.prospectusVersion.create({ data: { label: `v-${randomUUID().slice(0, 8)}`, sha256: SHA, issuedOn: '2026-11-01', createdBy: BOSS, ...over } });
  const figure = async (versionId: string, over: Record<string, unknown> = {}) =>
    app.claim.create({
      data: {
        id: randomUUID(),
        text: 'Modal paket owner Rp100 juta.',
        category: 'KEUANGAN',
        sourceKind: 'PROSPEKTUS',
        sourceRef: 'Prospektus bagian 4',
        validFrom: '2026-12-01',
        createdBy: WRITER,
        figureKey: 'paket.owner.modal',
        prospectusVersionId: versionId,
        ...over,
      } as never,
    });
  const approve = (id: string) => app.claim.update({ where: { id }, data: { status: 'APPROVED', approvedBy: BOSS, approvedAt: new Date() } });
  const approved = async (versionId: string, over: Record<string, unknown> = {}) => approve((await figure(versionId, over)).id);
  const plain = async (over: Record<string, unknown> = {}) => {
    const c = await app.claim.create({ data: { id: randomUUID(), text: 'Depot buka setiap hari.', category: 'PRODUK', sourceKind: 'DOKUMEN', sourceRef: 'SOP', validFrom: '2026-12-01', createdBy: WRITER, ...over } });
    return approve(c.id);
  };
  const review = (over: Record<string, unknown> = {}) =>
    app.legalReview.create({ data: { reviewerName: 'Dr. Contoh', docRef: 'Opini 12/2026', reviewedOn: '2026-12-01', scopeNote: 'Klaim keuangan', recordedBy: BOSS, ...over } });
  const state = async (claimId: string, day: string) => (await app.$queryRaw<{ s: string }[]>`SELECT claim_legal_state(${claimId}::uuid, ${day}) AS s`)[0]!.s;

  it('keeps one current prospectus version, never edits or deletes one, and ends the old one once', async () => {
    const a = await version({ label: '2026-11' });
    await expect(version({ label: '2026-12' })).rejects.toThrow(); // a second CURRENT
    await expect(version({ label: '2026-11', supersededOn: '2026-11-30' })).rejects.toThrow(); // label is unique
    await app.prospectusVersion.update({ where: { id: a.id }, data: { supersededOn: '2026-12-01' } });
    await expect(app.prospectusVersion.update({ where: { id: a.id }, data: { supersededOn: '2026-12-02' } })).rejects.toThrow(); // once
    await expect(app.prospectusVersion.update({ where: { id: a.id }, data: { sha256: 'c'.repeat(64) } })).rejects.toThrow();
    await expect(app.prospectusVersion.update({ where: { id: a.id }, data: { label: 'x' } })).rejects.toThrow();
    await expect(app.prospectusVersion.delete({ where: { id: a.id } })).rejects.toThrow();
    await expect(version({ label: '2026-12', issuedOn: '2026-02-30' })).rejects.toThrow(); // not a real day
    await expect(version({ label: 'y'.repeat(41), issuedOn: '2026-12-01' })).rejects.toThrow();
    await expect(version({ label: 'z', issuedOn: '2026-12-01', sha256: 'nope' })).rejects.toThrow();
    const b = await version({ label: '2026-12', issuedOn: '2026-12-01' });
    await expect(app.prospectusVersion.update({ where: { id: b.id }, data: { supersededOn: '2026-11-30' } })).rejects.toThrow(); // before it was issued
  });

  it('holds the shape of a figure and of the version link', async () => {
    const v = await version();
    await figure(v.id); // fine
    for (const figureKey of ['Paket', 'p', 'paket-modal', '1paket']) await expect(figure(v.id, { figureKey }), figureKey).rejects.toThrow();
    await expect(figure(v.id, { category: 'PRODUK' })).rejects.toThrow();
    await expect(figure(v.id, { sourceKind: 'DOKUMEN', category: 'HARGA' })).rejects.toThrow();
    await expect(figure(v.id, { prospectusVersionId: null })).rejects.toThrow(); // a prospectus figure names its version
    await figure(v.id, { sourceKind: 'ASUMSI_HQ', prospectusVersionId: null, text: 'Asumsi HQ: modal 100 juta.', figureKey: 'asumsi.modal' }); // an HQ assumption needs no version
    await expect(plain({ prospectusVersionId: v.id })).rejects.toThrow(); // a version only behind a prospectus source
    const c = await figure(v.id, { figureKey: null });
    await expect(app.claim.update({ where: { id: c.id }, data: { replacesId: c.id } })).rejects.toThrow(); // not itself
  });

  it('refuses a new official money draft with no version, while a legacy approved row that has none can still be withdrawn or given an end day', async () => {
    const legacy = async (validTo: string | null = null) => {
      const id = randomUUID();
      await db.superuser.$transaction(async (tx) => {
        await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica'); // the way an AI-30 row got there: no new-row guard
        await tx.$executeRawUnsafe(
          `INSERT INTO claims (id, text, category, source_kind, source_ref, status, valid_from, valid_to, created_by, approved_by, approved_at) VALUES ('${id}', 'Modal lama Rp90 juta.', 'KEUANGAN', 'PROSPEKTUS', 'Prospektus lama', 'APPROVED', '2026-10-01', ${validTo ? `'${validTo}'` : 'NULL'}, '${WRITER}', '${BOSS}', now())`,
        );
      });
      return id;
    };
    await expect(app.claim.create({ data: { id: randomUUID(), text: 'Modal baru Rp100 juta.', category: 'KEUANGAN', sourceKind: 'PROSPEKTUS', sourceRef: 'P', validFrom: '2026-12-01', createdBy: WRITER } })).rejects.toThrow();
    const direksi = { read: true, manage: true, stop: true, role: 'DIREKTUR' };
    const who = { sub: randomUUID(), role: 'DIREKTUR' };
    const toWithdraw = await legacy();
    expect(await withdrawClaim(app, who, direksi, toWithdraw, 'Diganti')).toMatchObject({ ok: true, done: 'WITHDRAWN' });
    const toEnd = await legacy();
    const tomorrow = new Date(Date.now() + 86_400_000 + 7 * 3_600_000).toISOString().slice(0, 10);
    expect(await setEndDay(app, who, direksi, toEnd, tomorrow)).toMatchObject({ ok: true, done: 'END_DAY' });
    expect((await app.claim.findUnique({ where: { id: toEnd } }))?.validTo).toBe(tomorrow);
  });

  it('allows one approved claim per figure key on any day: overlap refused, adjacent ranges and other keys allowed', async () => {
    const v = await version();
    const a = await figure(v.id, { validFrom: '2026-12-01', validTo: '2026-12-31' });
    await approve(a.id);
    const overlap = await figure(v.id, { validFrom: '2026-12-31' });
    await expect(approve(overlap.id)).rejects.toThrow();
    const open = await figure(v.id, { validFrom: '2026-11-15' }); // open end overlaps December
    await expect(approve(open.id)).rejects.toThrow();
    const next = await figure(v.id, { validFrom: '2027-01-01' });
    await approve(next.id); // adjacent
    const other = await figure(v.id, { figureKey: 'paket.owner.bagi_hasil', validFrom: '2026-12-01' });
    await approve(other.id); // another key
    // Moving the end day of an approved claim into another one's days is refused as well.
    await expect(app.claim.update({ where: { id: a.id }, data: { validTo: '2027-01-10' } })).rejects.toThrow();
    await app.claim.update({ where: { id: a.id }, data: { validTo: '2026-12-20' } }); // shortening is fine
    // Once the first is withdrawn its days are free again.
    await app.claim.update({ where: { id: next.id }, data: { status: 'WITHDRAWN', withdrawnBy: BOSS, withdrawnAt: new Date(), withdrawReason: 'Salah' } });
    const again = await figure(v.id, { validFrom: '2027-01-01' });
    await approve(again.id);
  });

  it('keeps the new columns locked once a claim is approved, and lets only the end day and the withdrawal change', async () => {
    const v = await version();
    const w = await version({ label: 'lain', supersededOn: '2026-11-30' });
    const c = await approved(v.id);
    const old = await plain();
    await expect(app.claim.update({ where: { id: c.id }, data: { figureKey: 'paket.lain' } })).rejects.toThrow();
    await expect(app.claim.update({ where: { id: c.id }, data: { replacesId: old.id } })).rejects.toThrow();
    await expect(app.claim.update({ where: { id: c.id }, data: { prospectusVersionId: w.id } })).rejects.toThrow();
    await expect(app.claim.update({ where: { id: c.id }, data: { text: 'Modal paket owner Rp200 juta.' } })).rejects.toThrow();
    await app.claim.update({ where: { id: c.id }, data: { validTo: '2027-06-30' } });
  });

  it('accepts the new event kinds and nothing else', async () => {
    const c = await plain();
    for (const kind of ['END_DAY', 'REPLACED', 'LEGAL']) await app.claimEvent.create({ data: { claimId: c.id, kind, by: BOSS, note: 'x' } });
    await expect(app.claimEvent.create({ data: { claimId: c.id, kind: 'OTHER', by: BOSS } })).rejects.toThrow();
  });

  it('records a legal review of an approved claim only, and never changes or deletes it, even as the owner', async () => {
    const v = await version();
    const c = await approved(v.id);
    const draft = await figure(v.id, { figureKey: 'paket.draf' });
    const r = await review();
    await expect(app.legalReviewItem.create({ data: { reviewId: r.id, claimId: draft.id, outcome: 'CLEARED' } })).rejects.toThrow(); // a draft claim
    const item = await app.legalReviewItem.create({ data: { reviewId: r.id, claimId: c.id, outcome: 'CLEARED' } });
    await expect(app.legalReviewItem.create({ data: { reviewId: r.id, claimId: c.id, outcome: 'NOT_CLEARED' } })).rejects.toThrow(); // once per review
    await expect(app.legalReviewItem.create({ data: { reviewId: r.id, outcome: 'CLEARED' } })).rejects.toThrow(); // names nothing
    await expect(app.legalReviewItem.create({ data: { reviewId: r.id, claimId: c.id, prospectusVersionId: v.id, outcome: 'CLEARED' } })).rejects.toThrow(); // names both
    await app.legalReviewItem.create({ data: { reviewId: (await review({ docRef: 'Opini 2' })).id, prospectusVersionId: v.id, outcome: 'CLEARED' } }); // a version is fine
    await expect(review({ reviewedOn: '2026-02-30' })).rejects.toThrow();
    await expect(review({ validUntil: '2026-11-30' })).rejects.toThrow();
    await expect(review({ reviewerName: '' })).rejects.toThrow();
    await expect(review({ docSha256: 'nope' })).rejects.toThrow();
    await expect(app.legalReview.update({ where: { id: r.id }, data: { scopeNote: 'x' } })).rejects.toThrow();
    await expect(app.legalReview.delete({ where: { id: r.id } })).rejects.toThrow();
    await expect(app.legalReviewItem.update({ where: { id: item.id }, data: { outcome: 'NOT_CLEARED' } })).rejects.toThrow();
    await expect(app.legalReviewItem.delete({ where: { id: item.id } })).rejects.toThrow();
    for (const table of ['legal_reviews', 'legal_review_items']) {
      await expect(db.owner.$executeRawUnsafe(`DELETE FROM ${table}`)).rejects.toThrow();
      await expect(db.owner.$executeRawUnsafe(`TRUNCATE ${table}`)).rejects.toThrow();
    }
  });

  it('answers claim_legal_state like legalState: newest review decides, CLEARED expires, CHANGES is not cleared', async () => {
    const v = await version();
    const c = await approved(v.id);
    expect(await state(c.id, '2026-12-05')).toBe('NONE');
    const first = await review({ reviewedOn: '2026-12-01', validUntil: '2026-12-10' });
    await app.legalReviewItem.create({ data: { reviewId: first.id, claimId: c.id, outcome: 'CLEARED' } });
    expect(await state(c.id, '2026-12-10')).toBe('CLEARED');
    expect(await state(c.id, '2026-12-11')).toBe('EXPIRED');
    const second = await review({ reviewedOn: '2026-12-02', docRef: 'Opini 2' });
    await app.legalReviewItem.create({ data: { reviewId: second.id, claimId: c.id, outcome: 'CLEARED_WITH_CHANGES' } });
    expect(await state(c.id, '2026-12-05')).toBe('CHANGES');
    const third = await review({ reviewedOn: '2026-12-03', docRef: 'Opini 3' });
    await app.legalReviewItem.create({ data: { reviewId: third.id, claimId: c.id, outcome: 'NOT_CLEARED' } });
    expect(await state(c.id, '2026-12-05')).toBe('NOT_CLEARED');
    const fourth = await review({ reviewedOn: '2026-12-04', docRef: 'Opini 4' });
    await app.legalReviewItem.create({ data: { reviewId: fourth.id, claimId: c.id, outcome: 'CLEARED' } });
    expect(await state(c.id, '2026-12-05')).toBe('CLEARED');
  });

  it('runs the rollback script of the migration header cleanly, in its order (itself rolled back)', async () => {
    // Newest migration first: the ad gate (AI-30c), whose recorded opinion points at legal_reviews, then the site (AI-15 S1)
    // views, then its tables and functions, which depend on claim_legal_state, then this one's.
    const rollback = [
      'DROP TABLE ad_gate_events, ad_gate',
      'DROP VIEW site_live_pages, site_live_claims',
      'DROP FUNCTION site_claim_legal_state(uuid, text)',
      'DROP TABLE site_daily_hits, site_version_claims, site_page_versions, site_pages',
      'DROP FUNCTION site_version_transition(), site_cites_valid(), site_version_claims_editable(), site_version_deletable()',
      'DROP TYPE "SiteVersionStatus"',
      'DROP TABLE legal_review_items, legal_reviews',
      'DROP FUNCTION claim_legal_state(uuid, text)',
      'DROP TRIGGER claim_figure_single ON claims',
      'DROP FUNCTION claim_figure_single()',
      'ALTER TABLE claims DROP CONSTRAINT claims_figure_shape, DROP CONSTRAINT claims_prospectus_source, DROP CONSTRAINT claims_official_money, DROP CONSTRAINT claims_replaces_other, DROP COLUMN figure_key, DROP COLUMN prospectus_version_id, DROP COLUMN replaces_id',
      'DROP TABLE prospectus_versions',
      'DROP FUNCTION prospectus_version_locked(), legal_item_on_approved()',
      'DROP TYPE "LegalOutcome"',
    ];
    await expect(
      db.owner.$transaction(async (tx) => {
        for (const sql of rollback) await tx.$executeRawUnsafe(sql);
        throw new Error('rolled back on purpose');
      }),
    ).rejects.toThrow('rolled back on purpose');
    expect(await app.prospectusVersion.count()).toBe(0); // still there: the rollback was itself rolled back
  });
});
