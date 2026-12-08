import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';

import type { PrismaClient } from '@/generated/prisma/client';
import { SITE_RISK_VERSION } from '@/lib/claims/rules';
import { acceptSiteRisk, revokeSiteRisk } from '@/lib/claims/service';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

// The owner's "risiko diterima" per claim, for the public site only (migration 20261223100000), on real Postgres as the app's role:
// the guard trigger, the append-only trail, and claim_site_cleared() through the LIVE check of site_cites_valid. CI is the proof.
const WRITER = randomUUID();
const EDITOR = randomUUID();
const BOSS = randomUUID();
const OWNER = randomUUID();
const owner = { read: true, manage: true, stop: true, role: 'SUPER_ADMIN' };
const BLOCKS = [{ type: 'PARAGRAPH', text: 'Isi halaman.' }];

describeDb('claim_site_risk: the owner accepts the risk of a price or partnership claim on the site', () => {
  let db: FreshDatabase;
  let app: PrismaClient;
  let pageId: string;
  let n = 1;
  beforeAll(async () => {
    db = await freshDatabase();
    app = db.app;
    await db.owner.$executeRawUnsafe('DROP INDEX IF EXISTS site_page_versions_one_open');
    pageId = (await app.sitePage.findUniqueOrThrow({ where: { slug: 'beranda' } })).id;
  }, 180_000);
  afterAll(async () => db?.drop());
  beforeEach(async () => {
    await db.superuser.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
      for (const table of ['claim_site_risk', 'site_version_claims', 'legal_review_items', 'legal_reviews', 'claim_events', 'claims']) await tx.$executeRawUnsafe(`DELETE FROM ${table}`);
      await tx.$executeRawUnsafe('DELETE FROM site_page_versions WHERE number > 1');
    });
  });

  const claim = async (over: Record<string, unknown> = {}) => {
    const c = await app.claim.create({ data: { id: randomUUID(), text: 'Mitra mendapat pelatihan awal.', category: 'KEMITRAAN', sourceKind: 'DOKUMEN', sourceRef: 'Daftar paket', validFrom: '2026-01-01', createdBy: WRITER, ...over } as never });
    return app.claim.update({ where: { id: c.id }, data: { status: 'APPROVED', approvedBy: BOSS, approvedAt: new Date() } });
  };
  const insert = (c: { id: string; approvedAt: Date | null }, over: Record<string, unknown> = {}) =>
    app.claimSiteRisk.create({ data: { claimId: c.id, acceptedBy: OWNER, statementVersion: SITE_RISK_VERSION, claimApprovedAt: c.approvedAt!, ...over } });
  const setStatus = (id: string, data: Record<string, unknown>) => app.sitePageVersion.update({ where: { id }, data: data as never });
  /** An APPROVED version citing the claim, ready for "Tayangkan". */
  const approved = async (claimId: string) => {
    const v = await app.sitePageVersion.create({ data: { pageId, number: ++n, title: 'Judul', metaTitle: 'Judul', metaDescription: 'Deskripsi.', blocks: BLOCKS, createdBy: WRITER } as never });
    await app.siteVersionClaim.create({ data: { versionId: v.id, claimId } });
    await setStatus(v.id, { status: 'PENDING', submittedAt: new Date(), submittedBy: EDITOR });
    await setStatus(v.id, { status: 'APPROVED', decidedBy: BOSS, decidedAt: new Date() });
    return v.id;
  };
  const publish = (id: string) => setStatus(id, { status: 'LIVE', liveFrom: new Date() });

  it('the statement version in the database is the constant', async () => {
    const c = await claim();
    await expect(insert(c, { statementVersion: '2026-11-01' })).rejects.toThrow(/current statement version/);
    await insert(c);
    // A price figure from a registered prospectus is eligible too.
    const pv = await app.prospectusVersion.create({ data: { label: `P-${++n}`, sha256: 'a'.repeat(64), issuedOn: '2026-12-01', createdBy: WRITER } });
    await insert(await claim({ category: 'HARGA', sourceKind: 'PROSPEKTUS', figureKey: 'paket.owner.harga', prospectusVersionId: pv.id, text: 'Paket Owner Rp388 juta.' }));
  });

  it('refuses what the rules refuse, in the database too', async () => {
    const tooOld = (await claim()).approvedAt!;
    await expect(insert({ id: (await claim({ category: 'KEUANGAN', sourceKind: 'ASUMSI_HQ', text: 'Asumsi HQ: modal.' })).id, approvedAt: tooOld })).rejects.toThrow(/partnership or price/);
    await expect(insert(await claim({ sourceKind: 'ASUMSI_HQ', text: 'Asumsi HQ: harga paket.' }))).rejects.toThrow(/partnership or price/);
    await expect(insert(await claim({ category: 'PRODUK', sourceKind: 'DOKUMEN' }))).rejects.toThrow(/partnership or price/);
    await expect(insert(await claim({ category: 'HARGA' }))).rejects.toThrow(/partnership or price/); // a HARGA claim without a figure key is not legal-required
    await expect(insert(await claim(), { acceptedBy: BOSS })).rejects.toThrow(/approver/);
    await expect(insert(await claim(), { claimApprovedAt: new Date('2026-01-01T00:00:00Z') })).rejects.toThrow(/approval/);
    await expect(insert(await claim({ validTo: '2026-01-02' }))).rejects.toThrow(/still valid/);
    const draft = await app.claim.create({ data: { id: randomUUID(), text: 'Mitra mendapat pelatihan awal.', category: 'KEMITRAAN', sourceKind: 'DOKUMEN', sourceRef: 'x', validFrom: '2026-01-01', createdBy: WRITER } as never });
    await expect(insert({ id: draft.id, approvedAt: new Date() })).rejects.toThrow(/approved claim/);
    for (const outcome of ['CLEARED', 'NOT_CLEARED', 'CLEARED_WITH_CHANGES'] as const) {
      const c = await claim();
      const r = await app.legalReview.create({ data: { reviewerName: 'Dr. Contoh', docRef: `Opini ${++n}`, reviewedOn: '2026-12-01', scopeNote: 'Situs', recordedBy: BOSS } });
      await app.legalReviewItem.create({ data: { reviewId: r.id, claimId: c.id, outcome } });
      await expect(insert(c), outcome).rejects.toThrow(/no legal review/);
    }
  });

  it('is append only: one open row per claim, revoked once, never deleted', async () => {
    const c = await claim();
    const row = await insert(c);
    await expect(insert(c)).rejects.toThrow(); // unique: revoke first
    await expect(app.claimSiteRisk.update({ where: { id: row.id }, data: { statementVersion: '2026-01-01' } })).rejects.toThrow(/only be revoked/);
    await expect(app.claimSiteRisk.update({ where: { id: row.id }, data: { revokedAt: new Date() } })).rejects.toThrow(); // revoked_by too
    await app.claimSiteRisk.update({ where: { id: row.id }, data: { revokedBy: OWNER, revokedAt: new Date() } });
    await expect(app.claimSiteRisk.update({ where: { id: row.id }, data: { revokedBy: BOSS, revokedAt: new Date() } })).rejects.toThrow(/only be revoked/);
    await expect(app.claimSiteRisk.delete({ where: { id: row.id } })).rejects.toThrow(/never deleted|permission denied/);
    await insert(c); // after the revoke a new acceptance may be recorded
  });

  it('"Tayangkan": a price claim goes LIVE on a current acceptance, and not before, after a revoke, or beside a review', async () => {
    const c = await claim();
    const v = await approved(c.id);
    await expect(publish(v)).rejects.toThrow(/legal clearance/);
    expect(await acceptSiteRisk(app, { sub: BOSS, role: 'SUPER_ADMIN' }, owner, c.id, true)).toEqual({ ok: false, error: 'SAME_PERSON' });
    expect(await acceptSiteRisk(app, { sub: OWNER, role: 'SUPER_ADMIN' }, owner, c.id, true)).toMatchObject({ ok: true });
    await publish(v);
    expect((await app.sitePageVersion.findUniqueOrThrow({ where: { id: v } })).status).toBe('LIVE');
    // Revoke: the page stays LIVE, a new version is refused.
    expect(await revokeSiteRisk(app, { sub: OWNER, role: 'SUPER_ADMIN' }, owner, c.id)).toMatchObject({ ok: true });
    expect((await app.sitePageVersion.findUniqueOrThrow({ where: { id: v } })).status).toBe('LIVE');
    await expect(publish(await approved(c.id))).rejects.toThrow(/legal clearance/);
    // A review that exists and does not clear it wins over a current acceptance.
    const d = await claim();
    await insert(d);
    const r = await app.legalReview.create({ data: { reviewerName: 'Dr. Contoh', docRef: `Opini ${++n}`, reviewedOn: '2026-12-03', scopeNote: 'Situs', recordedBy: BOSS } });
    await app.legalReviewItem.create({ data: { reviewId: r.id, claimId: d.id, outcome: 'NOT_CLEARED' } });
    await expect(publish(await approved(d.id))).rejects.toThrow(/legal clearance/);
  });

  it('is never deleted or truncated, by any role', async () => {
    await insert(await claim());
    await expect(db.owner.$executeRawUnsafe('TRUNCATE claim_site_risk')).rejects.toThrow();
    const can = async (priv: string) => (await db.superuser.$queryRawUnsafe<{ ok: boolean }[]>(`SELECT has_table_privilege('ai_test_app', 'claim_site_risk', '${priv}') AS ok`))[0]!.ok;
    expect([await can('DELETE'), await can('TRUNCATE'), await can('UPDATE')]).toEqual([false, false, true]);
  });

  it('a stale statement version does not open the LIVE check', async () => {
    const c = await claim();
    await db.superuser.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
      await tx.$executeRawUnsafe(`INSERT INTO claim_site_risk (claim_id, accepted_by, statement_version, claim_approved_at) SELECT id, '${OWNER}', '2026-11-01', approved_at FROM claims WHERE id = '${c.id}'`);
    });
    await expect(publish(await approved(c.id))).rejects.toThrow(/legal clearance/);
  });
});
