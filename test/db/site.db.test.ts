import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';

import type { PrismaClient } from '@/generated/prisma/client';
import { SITE_RISK_VERSION } from '@/lib/claims/rules';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

// AI-15 PR-S1 on real Postgres, as the app's role: the six seeded pages, the version states and the second
// person, the hold on "a page cites only approved, valid and (to go LIVE) legal-cleared claims", the two views
// the site service reads, the hit counts and the privileges of the future ai_site role. CI is the proof.
const WRITER = randomUUID();
const EDITOR = randomUUID();
const BOSS = randomUUID();
const BLOCKS = [{ type: 'PARAGRAPH', text: 'Isi halaman.' }];

describeDb('AI-15: the public site on real Postgres', () => {
  let db: FreshDatabase;
  let app: PrismaClient;
  let pageId: string;
  let n = 1;
  beforeAll(async () => {
    db = await freshDatabase();
    app = db.app;
    // The one-unfinished-version-per-page index (S2) is tested in site-cms.db.test.ts; these tests open many versions of one page at once.
    await db.owner.$executeRawUnsafe('DROP INDEX IF EXISTS site_page_versions_one_open');
    pageId = (await app.sitePage.findUniqueOrThrow({ where: { slug: 'beranda' } })).id;
  }, 180_000);
  afterAll(async () => db?.drop());
  beforeEach(async () => {
    await db.superuser.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
      for (const table of ['site_version_claims', 'legal_review_items', 'legal_reviews', 'content_claims', 'claim_events', 'claims']) await tx.$executeRawUnsafe(`DELETE FROM ${table}`);
      await tx.$executeRawUnsafe('DELETE FROM site_page_versions WHERE number > 1');
      await tx.$executeRawUnsafe('DELETE FROM site_daily_hits');
    });
  });

  const version = (over: Record<string, unknown> = {}) =>
    app.sitePageVersion.create({ data: { pageId, number: ++n, title: 'Judul', metaTitle: 'Judul', metaDescription: 'Deskripsi.', blocks: BLOCKS, createdBy: WRITER, ...over } as never });
  const setStatus = (id: string, data: Record<string, unknown>) => app.sitePageVersion.update({ where: { id }, data: data as never });
  const submit = (id: string, by = EDITOR) => setStatus(id, { status: 'PENDING', submittedAt: new Date(), submittedBy: by });
  const approve = (id: string, by = BOSS) => setStatus(id, { status: 'APPROVED', decidedBy: by, decidedAt: new Date() });
  const publish = (id: string) => setStatus(id, { status: 'LIVE', liveFrom: new Date() });
  const claim = async (over: Record<string, unknown> = {}) => {
    const c = await app.claim.create({ data: { id: randomUUID(), text: 'Depot buka setiap hari.', category: 'PRODUK', sourceKind: 'DOKUMEN', sourceRef: 'SOP', validFrom: '2026-01-01', createdBy: WRITER, ...over } as never });
    return app.claim.update({ where: { id: c.id }, data: { status: 'APPROVED', approvedBy: BOSS, approvedAt: new Date() } });
  };
  const cite = (versionId: string, claimId: string) => app.siteVersionClaim.create({ data: { versionId, claimId } });
  const approved = async (cited: string[] = []) => {
    const v = await version();
    for (const c of cited) await cite(v.id, c);
    await submit(v.id);
    return approve(v.id);
  };

  it('seeds the seven fixed pages, each with one DRAFT version of skeleton copy (AK-5a: the Beranda draft replaced the seed in place)', async () => {
    const pages = await app.sitePage.findMany({ include: { versions: true }, orderBy: { slug: 'asc' } });
    expect(pages.map((p) => p.slug)).toEqual(['beranda', 'depot', 'faq', 'kelola', 'konsultasi', 'peluang', 'tentang']);
    for (const p of pages) expect(p.versions.map((v) => [v.number, v.status]), p.slug).toEqual([[1, 'DRAFT']]);
    await expect(app.sitePage.create({ data: { slug: 'Beranda' } })).rejects.toThrow(); // slug shape
    await expect(app.sitePage.create({ data: { slug: 'beranda' } })).rejects.toThrow(); // unique
  });

  it('AK-5a: a version cannot enter PENDING showing a claim or figure nested in a HERO, CARDS or TABLE block unless it cites it', async () => {
    const c = await claim({ category: 'KEMITRAAN', sourceKind: 'ASUMSI_HQ', text: 'Asumsi HQ: pelatihan awal untuk mitra.', figureKey: 'paket.owner.modal' });
    const nested = [
      [{ type: 'HERO', title: 'T', text: 'x', claimId: c.id }],
      [{ type: 'CARDS', items: [{ title: 'a', text: 'b', claimId: c.id }] }],
    ];
    for (const blocks of nested) {
      const v = await version({ blocks });
      await expect(submit(v.id), JSON.stringify(blocks)).rejects.toThrow(/does not cite/);
      await cite(v.id, c.id);
      await submit(v.id);
    }
    const t = await version({ blocks: [{ type: 'TABLE', columns: ['P', 'M'], rows: [{ label: 'O', cells: [{ figureKey: 'paket.owner.modal' }] }] }] });
    await expect(submit(t.id)).rejects.toThrow(/does not cite/);
    await cite(t.id, c.id);
    await submit(t.id);
  });

  it('refuses a version inserted in any state but DRAFT, and holds the shape of its words', async () => {
    await expect(version({ status: 'LIVE', decidedBy: BOSS, decidedAt: new Date(), liveFrom: new Date() })).rejects.toThrow(/always a draft/);
    await expect(version({ metaTitle: 'x'.repeat(61) })).rejects.toThrow();
    await expect(version({ metaDescription: 'x'.repeat(161) })).rejects.toThrow();
    await expect(version({ blocks: { type: 'PARAGRAPH' } })).rejects.toThrow(); // not a list
    await expect(version({ blocks: [{ type: 'PARAGRAPH', text: 'x'.repeat(21_000) }] })).rejects.toThrow(); // over 20 KB
  });

  it('rejects banned wording in any word of a page, across whitespace', async () => {
    for (const text of ['Pasti untung sejak bulan pertama.', 'Dijamin balik modal.', 'Ini testimoni pelanggan.', 'Pasti' + String.fromCharCode(160, 160) + 'untung ya.', 'Cari ' + ['inves', 'tor'].join('') + ' baru.']) {
      await expect(version({ blocks: [{ type: 'PARAGRAPH', text }] }), text).rejects.toThrow();
      await expect(version({ metaDescription: text }), text).rejects.toThrow();
      await expect(version({ title: text.slice(0, 100) }), text).rejects.toThrow();
    }
    await version({ blocks: [{ type: 'PARAGRAPH', text: 'Calon mitra bertanya.' }] });
  });

  it('moves only DRAFT/REJECTED -> PENDING -> APPROVED/REJECTED -> LIVE -> RETIRED', async () => {
    const v = await version();
    await expect(approve(v.id)).rejects.toThrow(); // DRAFT -> APPROVED
    await expect(publish(v.id)).rejects.toThrow(); // DRAFT -> LIVE
    await submit(v.id);
    await expect(publish(v.id)).rejects.toThrow(); // PENDING -> LIVE
    await setStatus(v.id, { status: 'REJECTED', decidedBy: BOSS, decidedAt: new Date(), rejectNote: 'Perbaiki kalimat.' });
    await setStatus(v.id, { blocks: [{ type: 'PARAGRAPH', text: 'Isi baru.' }], status: 'PENDING', submittedAt: new Date(), submittedBy: EDITOR, decidedBy: null, decidedAt: null, rejectNote: null });
    await approve(v.id);
    await publish(v.id);
    await expect(setStatus(v.id, { status: 'APPROVED' })).rejects.toThrow(); // LIVE -> APPROVED
    await expect(setStatus(v.id, { status: 'RETIRED', retiredBy: BOSS, retiredAt: new Date() })).rejects.toThrow(); // no reason
    await setStatus(v.id, { status: 'RETIRED', retiredBy: BOSS, retiredAt: new Date(), retiredNote: 'Diganti.' });
    await expect(setStatus(v.id, { status: 'LIVE' })).rejects.toThrow(); // RETIRED is final
  });

  it('needs a second person to approve: never who wrote, submitted or last edited it', async () => {
    for (const over of [{ createdBy: BOSS }, { lastEditedBy: BOSS }]) {
      const v = await version(over);
      await submit(v.id);
      await expect(approve(v.id), JSON.stringify(over)).rejects.toThrow();
    }
    const v = await version();
    await submit(v.id, BOSS);
    await expect(approve(v.id)).rejects.toThrow(); // the submitter
    await expect(approve(v.id, WRITER)).rejects.toThrow(); // the writer
    await approve(v.id, randomUUID());
  });

  it('keeps the words of a submitted version, and what it cites', async () => {
    const c = await claim();
    const v = await version();
    await cite(v.id, c.id);
    await submit(v.id);
    await expect(setStatus(v.id, { blocks: [{ type: 'PARAGRAPH', text: 'Lain.' }] })).rejects.toThrow();
    await expect(setStatus(v.id, { metaTitle: 'Lain' })).rejects.toThrow();
    await expect(setStatus(v.id, { title: 'Judul lain' })).rejects.toThrow();
    await expect(cite(v.id, (await claim()).id)).rejects.toThrow();
    await expect(app.siteVersionClaim.delete({ where: { versionId_claimId: { versionId: v.id, claimId: c.id } } })).rejects.toThrow();
  });

  it('lets a version enter PENDING or LIVE only when every CLAIM and FIGURE block has its citation row', async () => {
    const c = await claim();
    const fig = await claim({ category: 'KEMITRAAN', sourceKind: 'ASUMSI_HQ', text: 'Asumsi HQ: pelatihan awal untuk mitra.', figureKey: 'paket.owner.modal' });
    const blocks = [{ type: 'CLAIM', claimId: c.id }, { type: 'FIGURE', figureKey: 'paket.owner.modal' }];
    const none = await version({ blocks });
    await expect(submit(none.id)).rejects.toThrow(/does not cite/);
    await cite(none.id, c.id);
    await expect(submit(none.id)).rejects.toThrow(/does not cite/); // the figure is still missing
    await cite(none.id, fig.id);
    await submit(none.id); // with both rows it is allowed
    // A block that names a claim other than the cited one is refused too.
    const other = await version({ blocks: [{ type: 'CLAIM', claimId: (await claim()).id }] });
    await cite(other.id, c.id);
    await expect(submit(other.id)).rejects.toThrow(/does not cite/);
  });

  it('deletes only a DRAFT or REJECTED version', async () => {
    const draft = await version();
    await app.sitePageVersion.delete({ where: { id: draft.id } });
    const pending = await version();
    await submit(pending.id);
    await expect(app.sitePageVersion.delete({ where: { id: pending.id } })).rejects.toThrow(/never deleted/);
    await approve(pending.id);
    await expect(app.sitePageVersion.delete({ where: { id: pending.id } })).rejects.toThrow(/never deleted/);
    await publish(pending.id);
    await expect(app.sitePageVersion.delete({ where: { id: pending.id } })).rejects.toThrow(/never deleted/);
    await expect(app.$executeRawUnsafe(`DELETE FROM site_page_versions WHERE id = '${pending.id}'`)).rejects.toThrow(/never deleted/);
  });

  it('lets a version go PENDING only with claims that are approved and valid today', async () => {
    const draft = await app.claim.create({ data: { id: randomUUID(), text: 'Depot buka setiap hari.', category: 'PRODUK', sourceKind: 'DOKUMEN', sourceRef: 'SOP', validFrom: '2026-01-01', createdBy: WRITER } });
    const future = await claim({ validFrom: '2099-01-01' });
    const ended = await claim({ validFrom: '2026-01-01' });
    await db.superuser.$executeRawUnsafe(`UPDATE claims SET valid_to = '2026-01-02' WHERE id = '${ended.id}'`);
    for (const c of [draft, future, ended]) {
      const v = await version();
      await cite(v.id, c.id);
      await expect(submit(v.id), c.id).rejects.toThrow(/not approved and valid/);
    }
    const ok = await version();
    await cite(ok.id, (await claim()).id);
    await submit(ok.id);
  });

  it('refuses LIVE for a legal-required claim without a clearance, and lets it through once the review clears it', async () => {
    const c = await claim({ category: 'KEMITRAAN', text: 'Mitra mendapat pelatihan awal.' });
    const v = await approved([c.id]); // PENDING and APPROVED do not need the legal record
    await expect(publish(v.id)).rejects.toThrow(/legal clearance/);
    const review = await app.legalReview.create({ data: { reviewerName: 'Dr. Contoh', docRef: 'Opini 12/2026', reviewedOn: '2026-12-01', scopeNote: 'Klaim kemitraan', recordedBy: BOSS } });
    await app.legalReviewItem.create({ data: { reviewId: review.id, claimId: c.id, outcome: 'CLEARED_WITH_CHANGES' } });
    await expect(publish(v.id)).rejects.toThrow(/legal clearance/); // "with changes" is not cleared
    await app.legalReviewItem.create({ data: { reviewId: (await app.legalReview.create({ data: { reviewerName: 'Dr. Contoh', docRef: 'Opini 13/2026', reviewedOn: '2026-12-02', scopeNote: 'Ulang', recordedBy: BOSS } })).id, claimId: c.id, outcome: 'CLEARED' } });
    await publish(v.id);
    // A plain claim never needs a review.
    const plain = await approved([(await claim()).id]);
    await setStatus((await app.sitePageVersion.findFirstOrThrow({ where: { status: 'LIVE' } })).id, { status: 'RETIRED', retiredBy: BOSS, retiredAt: new Date(), retiredNote: 'Diganti.' });
    await publish(plain.id);
  });

  it('holds one LIVE version per page, and keeps a LIVE version when a claim it cites is withdrawn', async () => {
    const c = await claim();
    const first = await approved([c.id]);
    await publish(first.id);
    const second = await approved();
    await expect(publish(second.id)).rejects.toThrow(); // a second LIVE on the page
    await app.claim.update({ where: { id: c.id }, data: { status: 'WITHDRAWN', withdrawnBy: BOSS, withdrawnAt: new Date(), withdrawReason: 'Salah.' } });
    expect((await app.sitePageVersion.findUniqueOrThrow({ where: { id: first.id } })).status).toBe('LIVE');
  });

  it('can send an APPROVED version back to REJECTED only when a cited claim was withdrawn', async () => {
    const c = await claim();
    const v = await approved([c.id]);
    const back = { status: 'REJECTED', decidedBy: BOSS, decidedAt: new Date(), rejectNote: 'Klaim ditarik.' };
    await expect(setStatus(v.id, back)).rejects.toThrow();
    await app.claim.update({ where: { id: c.id }, data: { status: 'WITHDRAWN', withdrawnBy: BOSS, withdrawnAt: new Date(), withdrawReason: 'Salah.' } });
    await setStatus(v.id, back);
  });

  const FACT = { category: 'LAINNYA', sourceKind: 'DOKUMEN', sourceRef: 'Dokumen resmi' };
  const draftClaim = (over: Record<string, unknown>) =>
    app.claim.create({ data: { id: randomUUID(), text: 'STPW nomor 123/2026.', validFrom: '2026-01-01', createdBy: WRITER, ...FACT, figureKey: 'perusahaan.stpw', ...over } as never });
  const viewIds = async (ids: string[]) => (await app.$queryRaw<{ id: string }[]>`SELECT id::text AS id FROM site_live_claims WHERE id = ANY(${ids}::uuid[])`).map((r) => r.id).sort();

  it('company facts: the CHECK takes only the company shape; stpw and alamat go LIVE without a legal review; the view returns them uncited unless a review turns them down', async () => {
    const SHAPE = /claims_figure_shape/;
    await expect(draftClaim({ category: 'PRODUK' })).rejects.toThrow(SHAPE);
    await expect(draftClaim({ sourceKind: 'PENGUKURAN' })).rejects.toThrow(SHAPE);
    await expect(draftClaim({ figureKey: 'perusahaan.npwp' })).rejects.toThrow(SHAPE); // any other key keeps the old shape
    // the text: no percent sign, no money or return word, the STPW text starts with "STPW "
    await expect(draftClaim({ text: 'STPW 123, bagi hasil 30% per bulan.' })).rejects.toThrow(SHAPE);
    await expect(draftClaim({ text: 'STPW 123 Rp 10 juta.' })).rejects.toThrow(SHAPE);
    await expect(draftClaim({ text: 'STPW 123, omzet besar.' })).rejects.toThrow(SHAPE);
    await expect(draftClaim({ text: 'Nomor 123 tanpa awalan.' })).rejects.toThrow(SHAPE);
    await expect(draftClaim({ text: 'stpw 123 huruf kecil.' })).rejects.toThrow(SHAPE);
    // a digit or a sign touching the word, a joined phrase, an amount with separators, a character outside plain ASCII
    for (const text of ['STPW 123 Mitra dapat 50jt/bulan.', 'STPW 123, Rp5.000.000.', 'STPW 123, bagi-hasil.', 'STPW 123, 50.000.000 sebulan.', 'STPW 123, $500.', `STPW 123, mo${String.fromCharCode(0x200b)}dal.`, `STPW 123, m${String.fromCharCode(0x43e)}dal.`])
      await expect(draftClaim({ text }), text).rejects.toThrow(SHAPE);
    await expect(draftClaim({ figureKey: 'perusahaan.alamat', text: 'Jl. Contoh 1, 5000000 Bogor.' })).rejects.toThrow(SHAPE);
    await expect(draftClaim({ figureKey: 'perusahaan.alamat', text: 'Jl. Rpa Raya No. 3, Bogor 16111.' })).resolves.toBeTruthy(); // "Rpa" is not "rp"; five digits are a postal code
    await expect(draftClaim({ figureKey: 'perusahaan.alamat', text: 'Jl. Contoh 1, laba 10 persen.' })).rejects.toThrow(SHAPE);
    await expect(draftClaim({ figureKey: 'perusahaan.alamat', text: 'Jl. Contoh 1, 5% per bulan.' })).rejects.toThrow(SHAPE);
    // the keys are reserved: an old-shape row cannot carry them
    await expect(draftClaim({ category: 'HARGA', sourceKind: 'ASUMSI_HQ', text: 'Asumsi HQ: harga STPW.' })).rejects.toThrow(SHAPE);
    await expect(draftClaim({ category: 'KEUANGAN', sourceKind: 'ASUMSI_HQ', text: 'Asumsi HQ: modal.', figureKey: 'perusahaan.alamat' })).rejects.toThrow(SHAPE);
    await expect(draftClaim({ category: 'KEUANGAN', sourceKind: 'ASUMSI_HQ', text: 'Asumsi HQ: modal.', figureKey: 'paket.lama' })).resolves.toBeTruthy(); // the old shape still holds

    // the two real texts are accepted, and an approved one reaches the site view
    const stpw = await claim({ ...FACT, text: 'STPW PB-UMKU 912010986288800000009 (OSS, 22 Agustus 2023). Logo Waralaba Indonesia terdaftar WI-0016416-737.', figureKey: 'perusahaan.stpw' });
    const alamat = await claim({ ...FACT, text: 'Jl. KH Noer Ali No. 1B, Jakasampurna, Bekasi Barat, Bekasi 17145.', figureKey: 'perusahaan.alamat' });
    const ordinary = await claim({ text: 'Disetujui tetapi tidak dikutip.' });
    // Not cited by any LIVE page: both are still on the site view (the footer reads them), with no legal review at all; an ordinary claim is not.
    expect(await viewIds([stpw.id, alamat.id, ordinary.id])).toEqual([stpw.id, alamat.id].sort());
    // A review that does not clear a company fact still takes it off the view, as for any claim.
    const review = await app.legalReview.create({ data: { reviewerName: 'Dr. Contoh', docRef: 'Opini 20/2026', reviewedOn: '2026-12-03', scopeNote: 'STPW', recordedBy: BOSS } });
    await app.legalReviewItem.create({ data: { reviewId: review.id, claimId: stpw.id, outcome: 'NOT_CLEARED' } });
    expect(await viewIds([stpw.id, alamat.id])).toEqual([alamat.id]);

    // A LIVE version may show either one with no legal clearance.
    const shows = await version({ blocks: [{ type: 'FIGURE', figureKey: 'perusahaan.alamat' }, { type: 'FIGURE', figureKey: 'perusahaan.stpw' }] });
    await cite(shows.id, alamat.id);
    await cite(shows.id, stpw.id);
    await submit(shows.id);
    await approve(shows.id);
    await publish(shows.id);
    await setStatus(shows.id, { status: 'RETIRED', retiredBy: BOSS, retiredAt: new Date(), retiredNote: 'Diganti.' });
    // Negative control: another figure still needs a clearance.
    const money = await claim({ text: 'Asumsi HQ: modal paket owner.', category: 'KEUANGAN', sourceKind: 'ASUMSI_HQ', figureKey: 'paket.owner.modal' });
    const needs = await approved([money.id]);
    await expect(publish(needs.id)).rejects.toThrow(/legal clearance/);
  });

  it('shows the site only the LIVE version and the claims a LIVE version cites, today, not turned down by a review, with no person id', async () => {
    const ok = await claim();
    const reviewed = await claim({ text: 'Klaim yang ditinjau.' });
    const live = await approved([ok.id, reviewed.id]);
    await publish(live.id);
    await version({ blocks: [{ type: 'PARAGRAPH', text: 'Draf.' }] });
    const pages = await app.$queryRaw<{ slug: string; title: string; blocks: unknown }[]>`SELECT slug, title, blocks FROM site_live_pages`;
    expect(pages).toEqual([{ slug: 'beranda', title: 'Judul', blocks: BLOCKS }]);

    await app.claim.create({ data: { id: randomUUID(), text: 'Draf klaim.', category: 'PRODUK', sourceKind: 'DOKUMEN', sourceRef: 'SOP', validFrom: '2026-01-01', createdBy: WRITER } });
    await claim({ text: 'Disetujui tetapi tidak dikutip.' });
    const rows = async () => (await app.$queryRaw<{ id: string; legal_state: string }[]>`SELECT id::text AS id, legal_state FROM site_live_claims ORDER BY text`).map((r) => r.id).sort();
    expect(await rows()).toEqual([ok.id, reviewed.id].sort());
    // A review that does not clear it takes it off the site; no review at all leaves it.
    const review = await app.legalReview.create({ data: { reviewerName: 'Dr. Contoh', docRef: 'Opini 14/2026', reviewedOn: '2026-12-03', scopeNote: 'Ulang', recordedBy: BOSS } });
    await app.legalReviewItem.create({ data: { reviewId: review.id, claimId: reviewed.id, outcome: 'CLEARED_WITH_CHANGES' } });
    expect(await rows()).toEqual([ok.id]);
    // Ended claims go too.
    await db.superuser.$executeRawUnsafe(`UPDATE claims SET valid_to = '2026-01-02' WHERE id = '${ok.id}'`);
    expect(await rows()).toEqual([]);

    for (const view of ['site_live_pages', 'site_live_claims']) {
      const cols = await app.$queryRaw<{ column_name: string }[]>`SELECT column_name FROM information_schema.columns WHERE table_name = ${view}`;
      expect(cols.map((x) => x.column_name).filter((x) => /_by$|^by$|created|approved|submitted|decided|editor/.test(x)), view).toEqual([]);
    }
  });

  it('counts hits as aggregates only, with a known kind and no junk', async () => {
    const hit = (over: Record<string, unknown> = {}) => app.siteDailyHit.create({ data: { day: '2026-12-01', path: '/peluang', kind: 'VIEW', hits: 1, ...over } as never });
    await hit();
    await expect(hit()).rejects.toThrow(); // one row per day, path, kind, referrer, device
    await hit({ referrerHost: 'google.com', device: 'mobile' });
    await expect(hit({ kind: 'CLICK' })).rejects.toThrow();
    await expect(hit({ day: '2026-13-01' })).rejects.toThrow();
    await expect(hit({ hits: -1, kind: 'WA_CLICK' })).rejects.toThrow();
    await expect(hit({ path: '' , kind: 'FORM_SENT' })).rejects.toThrow();
    const cols = await app.$queryRaw<{ column_name: string }[]>`SELECT column_name FROM information_schema.columns WHERE table_name = 'site_daily_hits' ORDER BY ordinal_position`;
    expect(cols.map((x) => x.column_name)).toEqual(['day', 'path', 'kind', 'referrer_host', 'device', 'hits']);
  });

  it('counts a hit by upsert as the site role (S3): one row per day, path and kind, hits added, the kind list held', async () => {
    const role = `ai_site_h${randomUUID().slice(0, 8).replace(/-/g, '')}`;
    const sql = readFileSync(join(process.cwd(), 'prisma/migrations/20261129120100_ai15b_site_views/migration.sql'), 'utf8');
    try {
      await db.superuser.$executeRawUnsafe(`CREATE ROLE ${role} NOLOGIN`);
      await db.owner.$executeRawUnsafe(sql.slice(sql.indexOf('DO ' + '$$')).replaceAll('ai_site', role));
      const count = (kind: string) =>
        db.superuser.$transaction(async (tx) => {
          await tx.$executeRawUnsafe(`SET LOCAL ROLE ${role}`);
          await tx.$executeRawUnsafe(
            `INSERT INTO site_daily_hits (day, path, kind, hits) VALUES ('2026-12-01', '/peluang', '${kind}', 1) ON CONFLICT (day, path, kind, referrer_host, device) DO UPDATE SET hits = site_daily_hits.hits + 1`,
          );
        });
      await count('VIEW');
      await count('VIEW');
      await count('WA_CLICK');
      const rows = await app.siteDailyHit.findMany({ orderBy: { kind: 'asc' } });
      expect(rows.map((r) => [r.path, r.kind, r.hits, r.referrerHost, r.device])).toEqual([
        ['/peluang', 'VIEW', 2, '', ''],
        ['/peluang', 'WA_CLICK', 1, '', ''],
      ]);
      await expect(count('MYSTERY')).rejects.toThrow();
    } finally {
      await db.superuser.$executeRawUnsafe(`DROP OWNED BY ${role}`).catch(() => undefined);
      await db.superuser.$executeRawUnsafe(`DROP ROLE IF EXISTS ${role}`).catch(() => undefined);
    }
  });

  it('grants a site role only the two views and the hit counts, when such a role exists', async () => {
    const role = `ai_site_t${randomUUID().slice(0, 8).replace(/-/g, '')}`;
    const sql = readFileSync(join(process.cwd(), 'prisma/migrations/20261129120100_ai15b_site_views/migration.sql'), 'utf8');
    const grants = sql.slice(sql.indexOf('DO ' + '$$'));
    expect(grants).toContain("rolname = 'ai_site'");
    try {
      await db.superuser.$executeRawUnsafe(`CREATE ROLE ${role} NOLOGIN`);
      await db.owner.$executeRawUnsafe(grants.replaceAll('ai_site', role));
      const can = async (table: string, priv: string) => (await db.superuser.$queryRawUnsafe<{ ok: boolean }[]>(`SELECT has_table_privilege('${role}', '${table}', '${priv}') AS ok`))[0]!.ok;
      expect([await can('site_live_pages', 'SELECT'), await can('site_live_claims', 'SELECT'), await can('site_daily_hits', 'INSERT'), await can('site_daily_hits', 'UPDATE'), await can('site_daily_hits', 'SELECT')]).toEqual([true, true, true, true, true]);
      for (const table of ['claims', 'site_page_versions', 'site_pages', 'site_version_claims', 'legal_reviews', 'claim_site_risk', 'prospects']) {
        for (const priv of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) {
          if (await db.superuser.$queryRawUnsafe<{ n: number }[]>(`SELECT 1 AS n FROM pg_class WHERE relname = '${table}'`).then((r) => r.length > 0)) expect(await can(table, priv), `${table} ${priv}`).toBe(false);
        }
      }
      expect(await can('site_daily_hits', 'DELETE')).toBe(false);
    } finally {
      await db.superuser.$executeRawUnsafe(`DROP OWNED BY ${role}`).catch(() => undefined);
      await db.superuser.$executeRawUnsafe(`DROP ROLE IF EXISTS ${role}`).catch(() => undefined);
    }
  });

  it('reads site_live_claims AS a site role: the legal state runs as its owner, the legal tables stay closed (go-live, 7 Dec 2026)', async () => {
    const role = `ai_site_r${randomUUID().slice(0, 8).replace(/-/g, '')}`;
    const stranger = `ai_x_${randomUUID().slice(0, 8).replace(/-/g, '')}`;
    const read = (file: string) => readFileSync(join(process.cwd(), 'prisma/migrations', file, 'migration.sql'), 'utf8');
    const doBlock = (sql: string) => sql.slice(sql.indexOf('DO ' + '$$'));
    try {
      await db.superuser.$executeRawUnsafe(`CREATE ROLE ${role} NOLOGIN`);
      await db.superuser.$executeRawUnsafe(`CREATE ROLE ${stranger} NOLOGIN`);
      // As on the box: the role holds the views' grants first, then this migration's grants run.
      await db.owner.$executeRawUnsafe(doBlock(read('20261129120100_ai15b_site_views')).replaceAll('ai_site', role));
      await db.owner.$executeRawUnsafe(doBlock(read('20261219100000_site_claims_definer')));
      await db.owner.$executeRawUnsafe(read('20261223100000_site_claim_owner_risk').slice(read('20261223100000_site_claim_owner_risk').lastIndexOf('DO ' + '$$')));
      const ok = await claim();
      const turnedDown = await claim({ text: 'Klaim yang ditolak.' });
      const accepted = await claim({ category: 'KEMITRAAN', text: 'Mitra mendapat pelatihan awal.' });
      await app.claimSiteRisk.create({ data: { claimId: accepted.id, acceptedBy: randomUUID(), statementVersion: SITE_RISK_VERSION, claimApprovedAt: accepted.approvedAt! } });
      await publish((await approved([ok.id, turnedDown.id, accepted.id])).id);
      const review = await app.legalReview.create({ data: { reviewerName: 'Dr. Contoh', docRef: 'Opini 21/2026', reviewedOn: '2026-12-03', scopeNote: 'Situs', recordedBy: BOSS } });
      await app.legalReviewItem.create({ data: { reviewId: review.id, claimId: turnedDown.id, outcome: 'NOT_CLEARED' } });
      const asSite = <T>(sql: string) =>
        db.superuser.$transaction(async (tx) => {
          await tx.$executeRawUnsafe(`SET LOCAL ROLE ${role}`);
          return tx.$queryRawUnsafe<T>(sql);
        });
      // Before the fix this read failed with "permission denied for table legal_review_items" and every page answered 503.
      const view = async () => (await asSite<{ id: string; legal_state: string }[]>('SELECT id::text AS id, legal_state FROM site_live_claims')).sort((a, b) => a.id.localeCompare(b.id));
      const byId = (rows: { id: string; legal_state: string }[]) => Object.fromEntries(rows.map((r) => [r.id, r.legal_state]));
      // The accepted partnership claim reads SITE_RISK, the plain one NONE, the turned-down one is hidden; all as the site role.
      expect(byId(await view())).toEqual({ [ok.id]: 'NONE', [accepted.id]: 'SITE_RISK' });
      // A revoked acceptance reads NONE again (the public page then leaves the number out).
      await app.claimSiteRisk.updateMany({ where: { claimId: accepted.id }, data: { revokedBy: randomUUID(), revokedAt: new Date() } });
      expect(byId(await view())).toEqual({ [ok.id]: 'NONE', [accepted.id]: 'NONE' });
      await expect(asSite('SELECT count(*) FROM claim_site_risk')).rejects.toThrow(/permission denied/);
      await expect(asSite('SELECT count(*) FROM legal_review_items')).rejects.toThrow(/permission denied/);
      const runs = async (who: string) => (await db.superuser.$queryRawUnsafe<{ ok: boolean }[]>(`SELECT has_function_privilege('${who}', 'site_claim_legal_state(uuid, text)', 'EXECUTE') AS ok`))[0]!.ok;
      expect([await runs(role), await runs(stranger)]).toEqual([true, false]); // only a role that may read the view
      const runsRisk = async (who: string) => (await db.superuser.$queryRawUnsafe<{ ok: boolean }[]>(`SELECT has_function_privilege('${who}', 'site_claim_site_cleared(uuid, text)', 'EXECUTE') AS ok`))[0]!.ok;
      expect([await runsRisk(role), await runsRisk(stranger)]).toEqual([true, false]);
      expect((await asSite<{ ok: boolean }[]>(`SELECT site_claim_site_cleared('${accepted.id}'::uuid, '2026-12-10') AS ok`))[0]!.ok).toBe(false); // runs as that role, and answers (revoked)
    } finally {
      for (const r of [role, stranger]) {
        await db.superuser.$executeRawUnsafe(`DROP OWNED BY ${r}`).catch(() => undefined);
        await db.superuser.$executeRawUnsafe(`DROP ROLE IF EXISTS ${r}`).catch(() => undefined);
      }
    }
  });
});
