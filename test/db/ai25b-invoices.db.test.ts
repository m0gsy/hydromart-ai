import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';

import type { PrismaClient } from '@/generated/prisma/client';
import { createProspect, requestPurge, type Ctx } from '@/lib/crm/service';
import { invoicePage } from '@/lib/docs/invoice-page';
import { invoiceView, openInvoice } from '@/lib/docs/invoice-public';
import { createInvoiceDraft, discardInvoice, getInvoice, issueInvoice, markPaid, voidInvoice } from '@/lib/docs/invoices';
import { signToken } from '@/lib/docs/link';
import { saveDocSettings } from '@/lib/docs/settings';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { addDays, wibDate } from '@/lib/read/format';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

// AI-25b on real Postgres: the two invoice kinds (booking fee early, the rest from day 14), numbers only from cleared claims,
// the gapless number taken at ISSUE under concurrency, VOID keeping its number, frozen rows, RLS, retention. CI is the proof.
// Times: rows take the DB clock, so the days below come from the clock too (a handover of today - 14 is exactly day 14).
const A = randomUUID();
const B = randomUUID();
const ANNA = randomUUID();
const BOSS = randomUUID();
const ENTITY = { id: A, name: 'PT Hydromart Kelola Profesional' };
const FIN = { sub: randomUUID(), role: 'FINANCE' };
const FIN2 = { sub: randomUUID(), role: 'FINANCE' };
const SECRET = 'k'.repeat(40);

describeDb('AI-25b: invoices on real Postgres', () => {
  let db: FreshDatabase;
  let app: PrismaClient;
  const today = wibDate(new Date());
  let phones = 0;
  beforeAll(async () => {
    process.env.INVOICES_ENABLED = 'true';
    db = await freshDatabase();
    app = db.app;
  }, 180_000);
  afterAll(async () => {
    delete process.env.INVOICES_ENABLED;
    await db?.drop();
  });
  beforeEach(async () => {
    process.env.INVOICES_ENABLED = 'true';
    await db.superuser.$executeRawUnsafe('TRUNCATE prospects, crm_legal_entities, invoice_counters, doc_settings, official_accounts CASCADE');
    await db.superuser.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
      for (const table of ['site_version_claims', 'legal_review_items', 'legal_reviews', 'content_claims', 'claim_events', 'claims', 'prospectus_versions']) await tx.$executeRawUnsafe(`DELETE FROM ${table}`);
      await tx.$executeRawUnsafe('SET LOCAL session_replication_role = DEFAULT');
    });
  });

  const ctx = (over: Partial<Ctx> = {}): Ctx => ({ db: app, legalEntityIds: [A], actor: ANNA, ...over });
  const inA = <T>(work: Parameters<typeof withLegalEntities<T>>[2]) => withLegalEntities(app, [A], work);

  /** An APPROVED claim, legal-cleared, following version v1. */
  async function claim(over: Record<string, unknown>, versionId: string, cleared = true) {
    const c = await app.claim.create({ data: { id: randomUUID(), text: 'x', category: 'KEUANGAN', sourceKind: 'PROSPEKTUS', sourceRef: 'Prospektus v1 hal. 4', validFrom: '2026-01-01', createdBy: ANNA, prospectusVersionId: versionId, ...over } as never });
    const row = await app.claim.update({ where: { id: c.id }, data: { status: 'APPROVED', approvedBy: BOSS, approvedAt: new Date() } });
    if (cleared) {
      const review = await app.legalReview.create({ data: { reviewerName: 'Dr. Contoh', docRef: `Opini ${c.id.slice(0, 6)}`, reviewedOn: '2026-01-15', scopeNote: 'Klaim biaya', recordedBy: BOSS } });
      await app.legalReviewItem.create({ data: { reviewId: review.id, claimId: row.id, outcome: 'CLEARED' } });
    }
    return row;
  }
  /** The registry, the PT account, the settings: everything an issue needs. */
  async function world(opts: { account?: boolean; prefix?: string } = {}) {
    const v = await app.prospectusVersion.create({ data: { label: 'v1', sha256: 'a'.repeat(64), issuedOn: '2026-01-01', createdBy: BOSS } });
    const booking = await claim({ text: 'Biaya pendaftaran Rp2.500.000.', figureKey: 'biaya.booking' }, v.id);
    const refund = await claim({ text: 'Biaya pendaftaran dikembalikan bila perjanjian tidak ditandatangani.', figureKey: 'biaya.booking.pengembalian' }, v.id);
    const fee = await claim({ text: 'Biaya waralaba Rp25.000.000 sekali bayar.' }, v.id);
    const assumption = await claim({ text: 'Asumsi HQ: biaya tambahan Rp1.000.000.', sourceKind: 'ASUMSI_HQ', sourceRef: 'Asumsi 2026', prospectusVersionId: null }, v.id);
    let account: string | null = null;
    if (opts.account !== false) {
      account = randomUUID();
      const sql = (s: string) => db.superuser.$executeRawUnsafe(s);
      await sql(`INSERT INTO official_accounts (id, legal_entity_id, bank_name, account_number, account_holder, evidence_ref, effective_from, created_by, last_edited_by) VALUES ('${account}', '${A}', 'Bank Contoh', '1234567890', 'PT Hydromart Kelola Profesional', 'Surat bank 12/2026', '2026-01-01', '${ANNA}', '${ANNA}')`);
      await sql(`UPDATE official_accounts SET status = 'PENDING', submitted_by = '${ANNA}', submitted_at = now() WHERE id = '${account}'`);
      await sql(`UPDATE official_accounts SET status = 'APPROVED', approved_by = '${BOSS}', approved_at = now() WHERE id = '${account}'`);
    }
    await saveDocSettings(app, [A], BOSS, 'SUPER_ADMIN', A, { quoteValidDays: 14, invoiceDueDays: 14, ppnBp: 0, isPkp: false, npwp: '01.234.567.8-901.000', legalAddress: 'Jl. Contoh 1, Bekasi', invoicePrefix: opts.prefix ?? 'HKP' });
    return { booking, refund, fee, assumption, account };
  }
  async function prospect(handedOn: string, stage = 'NEGOTIATION', entity = A) {
    const r = await createProspect(ctx({ legalEntityIds: [entity] }), { legalEntityId: entity, fullName: 'Calon Satu', city: 'Bogor', source: 'FORM_WARALABA', phones: [{ number: `08111${String(++phones).padStart(6, '0')}` }] });
    if (!('prospectId' in r)) throw new Error(JSON.stringify(r));
    await db.superuser.prospect.update({ where: { id: r.prospectId }, data: { stage: stage as never } });
    await db.superuser.prospectusHandover.create({ data: { prospectId: r.prospectId, legalEntityId: entity, handedOn, versionLabel: 'v1', sha256: 'a'.repeat(64), receiptRef: 'R-1', status: 'ACTIVE', recordedBy: ANNA } });
    return r.prospectId;
  }
  const draft = async (prospectId: string, kind: string, claimIds?: string[]) => {
    const r = await createInvoiceDraft(ctx(), { prospectId, kind, claimIds });
    if (!r.ok) throw new Error(r.error);
    return r.id;
  };
  /** The date of a handover is locked by a trigger; a test moves it with the triggers off (the same way the claims are cleared above). */
  const moveHandover = (prospectId: string, day: string) =>
    db.superuser.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
      await tx.$executeRawUnsafe(`UPDATE prospectus_handovers SET handed_on = '${day}' WHERE prospect_id = '${prospectId}'`);
      await tx.$executeRawUnsafe('SET LOCAL session_replication_role = DEFAULT');
    });
  const issue = (id: string, who = FIN) => issueInvoice(app, [A], who, ENTITY, id, '');
  /** The same DRAFT -> ISSUED step as the service, written by hand, to reach the trigger without the service rules. */
  const rawIssue = (id: string, account: string) =>
    inA((tx) =>
      tx.$executeRawUnsafe(
        `UPDATE invoices SET status = 'ISSUED', issue_date = '${today}', due_on = '${addDays(today, 14)}', account_id = '${account}', bank_name = 'Bank Contoh', account_number = '1234567890', account_holder = 'PT Hydromart Kelola Profesional', seller_name = 'PT Hydromart Kelola Profesional', snapshot_sha256 = '${'a'.repeat(64)}', issued_by = '${FIN.sub}', issued_at = now() WHERE id = '${id}'`,
      ),
    );
  const row = (id: string) => inA((tx) => tx.invoice.findUniqueOrThrow({ where: { id } }));

  it('has FORCE RLS on the three tables, and the counters take no write from the app role', async () => {
    const rows = await db.superuser.$queryRawUnsafe<{ relname: string; rls: boolean; force: boolean }[]>(
      `SELECT relname, relrowsecurity AS rls, relforcerowsecurity AS force FROM pg_class WHERE relname IN ('invoices', 'invoice_lines', 'invoice_counters') ORDER BY relname`,
    );
    expect(rows).toEqual([
      { relname: 'invoice_counters', rls: true, force: true },
      { relname: 'invoice_lines', rls: true, force: true },
      { relname: 'invoices', rls: true, force: true },
    ]);
    await expect(inA((tx) => tx.$executeRawUnsafe(`INSERT INTO invoice_counters (legal_entity_id, year, last_seq) VALUES ('${A}', 2099, 50)`))).rejects.toThrow(/permission denied/);
  });

  it('issues a booking fee before the 14 days: gapless number, the official account, history, and the public page', async () => {
    const w = await world();
    const p = await prospect(addDays(today, -1));
    expect(await createInvoiceDraft(ctx(), { prospectId: p, kind: 'REGULAR', claimIds: [w.fee.id] })).toEqual({ ok: false, error: 'TOO_EARLY', on: addDays(today, 13) });
    const id = await draft(p, 'BOOKING_FEE');
    const d = await getInvoice(app, [A], id);
    expect(d).toMatchObject({ status: 'DRAFT', number: null, subtotalIdr: 2_500_000n, totalIdr: 2_500_000n, billToName: 'Calon Satu', billToCity: 'Bogor' });
    expect(d!.lines.map((l) => [l.role, l.figureKey])).toEqual([['AMOUNT', 'biaya.booking'], ['TERMS', 'biaya.booking.pengembalian']]);
    expect(await issue(id, { sub: ANNA, role: 'FINANCE' })).toEqual({ ok: false, error: 'SAME_PERSON' });
    expect(await issue(id, { sub: FIN.sub, role: 'MARKETING' })).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(await issue(id)).toEqual({ ok: true, done: 'INVOICE_ISSUED', id });
    const r = await row(id);
    expect(r).toMatchObject({ status: 'ISSUED', number: `HKP/INV/${today.slice(0, 4)}/00001`, issuedBy: FIN.sub, bankName: 'Bank Contoh', accountNumber: '1234567890', sellerName: ENTITY.name, sellerNpwp: '01.234.567.8-901.000', dueOn: addDays(today, 14), issueDate: today, issuedAsAdmin: false });
    expect(r.snapshotSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(await db.superuser.prospectHistory.count({ where: { kind: 'INVOICE' } })).toBe(1);
    // The public page: only with the invoice signature, never with a quote's, never a draft.
    const env = { DOC_LINKS_MODE: 'on', DOC_LINK_SECRET: SECRET };
    const open = await openInvoice(app, signToken(id, 1, env, 'i'), env);
    expect(open?.number).toBe(r.number);
    const html = invoicePage(invoiceView(open!));
    expect(html).toContain('Rp2.500.000');
    expect(html).toContain('Bank Contoh, nomor rekening 1234567890');
    expect(await openInvoice(app, signToken(id, 1, env), env)).toBeNull();
    expect(await openInvoice(app, signToken(id, 2, env, 'i'), env)).toBeNull();
    expect(await openInvoice(app, signToken(id, 1, env, 'i'), { DOC_LINKS_MODE: 'on' })).toBeNull();
    const other = await draft(await prospect(addDays(today, -1)), 'BOOKING_FEE');
    expect(await openInvoice(app, signToken(other, 1, env, 'i'), env)).toBeNull();
  });

  it('holds the 14 days for a regular invoice in the database too, exactly on day 14', async () => {
    const w = await world();
    const p = await prospect(addDays(today, -14));
    const id = await draft(p, 'REGULAR', [w.fee.id]);
    await moveHandover(p, addDays(today, -13));
    expect(await issue(id)).toEqual({ ok: false, error: 'TOO_EARLY', on: addDays(today, 1) });
    await expect(rawIssue(id, w.account!)).rejects.toThrow(/waits 14 days/);
    await moveHandover(p, addDays(today, -14));
    expect(await issue(id)).toMatchObject({ ok: true });
    expect(await row(id)).toMatchObject({ kind: 'REGULAR', totalIdr: 25_000_000n });
  });

  it('takes numbers only from cleared claims of the right kind, and only the amounts the claim writes', async () => {
    const w = await world();
    const p = await prospect(addDays(today, -20));
    expect(await createInvoiceDraft(ctx(), { prospectId: p, kind: 'REGULAR', claimIds: [w.booking.id] })).toEqual({ ok: false, error: 'NO_FEE_CLAIM' });
    expect(await createInvoiceDraft(ctx(), { prospectId: p, kind: 'REGULAR', claimIds: [w.assumption.id] })).toEqual({ ok: false, error: 'NO_FEE_CLAIM' });
    expect(await createInvoiceDraft(ctx(), { prospectId: p, kind: 'REGULAR', claimIds: [] })).toEqual({ ok: false, error: 'NO_FEE_CLAIM' });
    expect(await createInvoiceDraft(ctx(), { prospectId: p, kind: 'BOOKING_FEE', memo: 'bayar 3 hari' })).toEqual({ ok: false, error: 'BAD_NOTE' });
    // A claim without a legal clearance cannot be a line.
    const open = await claim({ text: 'Biaya pelatihan Rp3.000.000.' }, (await app.prospectusVersion.findFirstOrThrow()).id, false);
    expect(await createInvoiceDraft(ctx(), { prospectId: p, kind: 'REGULAR', claimIds: [open.id] })).toEqual({ ok: false, error: 'NOT_CLEARED' });
    // A number nobody wrote: a line edited past the service is refused by the issue trigger.
    const id = await draft(p, 'REGULAR', [w.fee.id]);
    await db.superuser.$executeRawUnsafe(`UPDATE invoice_lines SET unit_idr = 1000, amount_idr = 1000 WHERE invoice_id = '${id}'`);
    expect(await issue(id)).toEqual({ ok: false, error: 'BAD_TOTALS' });
    await expect(rawIssue(id, w.account!)).rejects.toThrow(/does not match|not written in its claim/);
    // A claim that writes two different figures is no line, whichever figure the unit is.
    const two = await claim({ text: 'Biaya Rp1.000.000 atau Rp2.000.000 menurut paket.' }, (await app.prospectusVersion.findFirstOrThrow()).id);
    const multi = await draft(await prospect(addDays(today, -20)), 'REGULAR', [w.fee.id]);
    await db.superuser.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
      await tx.$executeRawUnsafe(`UPDATE invoice_lines SET claim_id = '${two.id}', claim_text = '${two.text}', unit_idr = 1000000, amount_idr = 1000000 WHERE invoice_id = '${multi}'`);
      await tx.$executeRawUnsafe(`UPDATE invoices SET subtotal_idr = 1000000, total_idr = 1000000 WHERE id = '${multi}'`);
      await tx.$executeRawUnsafe('SET LOCAL session_replication_role = DEFAULT');
    });
    await expect(rawIssue(multi, w.account!)).rejects.toThrow(/not written in its claim/);
    // A booking invoice cannot carry a regular line.
    const booking = await draft(await prospect(addDays(today, -1)), 'BOOKING_FEE');
    await db.superuser.$executeRawUnsafe(
      `INSERT INTO invoice_lines (id, invoice_id, legal_entity_id, position, role, claim_id, figure_key, label, claim_text, source_label, qty, unit_idr, amount_idr) VALUES ('${randomUUID()}', '${booking}', '${A}', 9, 'AMOUNT', '${w.fee.id}', NULL, 'Biaya', '${w.fee.text}', 'Prospektus', 1, 25000000, 25000000)`,
    );
    await db.superuser.$executeRawUnsafe(`UPDATE invoices SET subtotal_idr = 27500000, total_idr = 27500000 WHERE id = '${booking}'`);
    await expect(rawIssue(booking, w.account!)).rejects.toThrow(/not allowed on a booking fee|incomplete/);
  });

  it('refuses an invoice with no approved account, no prefix, or with the claim withdrawn since', async () => {
    const w = await world({ account: false, prefix: 'HKP' });
    const p = await prospect(addDays(today, -1));
    const id = await draft(p, 'BOOKING_FEE');
    expect(await issue(id)).toEqual({ ok: false, error: 'NO_OFFICIAL_ACCOUNT' });
    await db.superuser.$executeRawUnsafe(`INSERT INTO official_accounts (id, legal_entity_id, bank_name, account_number, account_holder, evidence_ref, effective_from, created_by, last_edited_by) VALUES ('${randomUUID()}', '${A}', 'Bank Contoh', '1234567890', 'PT Hydromart Kelola Profesional', 'Surat', '2026-01-01', '${ANNA}', '${ANNA}')`);
    expect(await issue(id)).toEqual({ ok: false, error: 'NO_OFFICIAL_ACCOUNT' }); // a draft account is not official
    await db.superuser.$executeRawUnsafe(`UPDATE official_accounts SET status = 'PENDING', submitted_by = '${ANNA}', submitted_at = now()`);
    await db.superuser.$executeRawUnsafe(`UPDATE official_accounts SET status = 'APPROVED', approved_by = '${BOSS}', approved_at = now()`);
    await db.superuser.$executeRawUnsafe(`UPDATE doc_settings SET invoice_prefix = NULL`);
    expect(await issue(id)).toEqual({ ok: false, error: 'NO_PREFIX' });
    await db.superuser.$executeRawUnsafe(`UPDATE doc_settings SET invoice_prefix = 'HKP'`);
    await db.superuser.$executeRawUnsafe(`UPDATE claims SET status = 'WITHDRAWN', withdrawn_by = '${BOSS}', withdrawn_at = now(), withdraw_reason = 'salah' WHERE id = '${w.booking.id}'`);
    expect(await issue(id)).toEqual({ ok: false, error: 'CLAIM_NOT_VALID' });
  });

  it('numbers without a gap under concurrent issues, gives the number back on a rollback, and counts each year alone', async () => {
    const w = await world();
    const ids: string[] = [];
    for (let i = 0; i < 6; i += 1) ids.push(await draft(await prospect(addDays(today, -1)), 'BOOKING_FEE'));
    const results = await Promise.all(ids.map((id) => issue(id)));
    expect(results.every((r) => r.ok)).toBe(true);
    const numbers = (await db.superuser.invoice.findMany({ select: { number: true } })).map((r) => r.number!).sort();
    const year = today.slice(0, 4);
    expect(numbers).toEqual([1, 2, 3, 4, 5, 6].map((n) => `HKP/INV/${year}/${String(n).padStart(5, '0')}`));
    // An issue that rolls back returns its number.
    const extra = await draft(await prospect(addDays(today, -1)), 'BOOKING_FEE');
    await expect(inA(async (tx) => { await tx.$executeRawUnsafe(`UPDATE invoices SET status = 'ISSUED', issue_date = '${today}', due_on = '${addDays(today, 14)}', account_id = '${w.account}', bank_name = 'Bank Contoh', account_number = '1234567890', account_holder = 'PT Hydromart Kelola Profesional', seller_name = 'PT', snapshot_sha256 = '${'a'.repeat(64)}', issued_by = '${FIN.sub}', issued_at = now() WHERE id = '${extra}'`); throw new Error('rollback'); })).rejects.toThrow('rollback');
    expect(await db.superuser.invoiceCounter.findMany()).toEqual([{ legalEntityId: A, year: Number(year), lastSeq: 6 }]);
    expect(await issue(extra)).toMatchObject({ ok: true });
    expect((await row(extra)).number).toBe(`HKP/INV/${year}/00007`);
    // Another year starts at 1 and does not move this one.
    // A direct call is refused; a year is counted alone, through an issue dated in it.
    await expect(inA((tx) => tx.$queryRawUnsafe(`SELECT invoice_take_number('${A}'::uuid, 2099)`))).rejects.toThrow(/only by issuing/);
    expect((await db.superuser.invoiceCounter.findFirstOrThrow({ where: { year: Number(year) } })).lastSeq).toBe(7);
    await expect(db.superuser.$queryRawUnsafe(`SELECT invoice_take_number('${A}'::uuid, 2099)`)).rejects.toThrow(/only by issuing/);
  });

  it('keeps the number of a void invoice, freezes an issued one, and takes a payment only as the total from someone else', async () => {
    await world();
    const first = await draft(await prospect(addDays(today, -1)), 'BOOKING_FEE');
    const second = await draft(await prospect(addDays(today, -1)), 'BOOKING_FEE');
    await issue(first);
    expect(await voidInvoice(app, [A], FIN, first, '  ')).toEqual({ ok: false, error: 'NOTE_REQUIRED' });
    expect(await voidInvoice(app, [A], FIN, first, 'Salah calon mitra')).toEqual({ ok: true, done: 'INVOICE_VOID', id: first });
    const voided = await row(first);
    expect(voided).toMatchObject({ status: 'VOID', voidReason: 'Salah calon mitra', voidedBy: FIN.sub });
    expect(voided.number).toMatch(/00001$/);
    await issue(second);
    expect((await row(second)).number).toMatch(/00002$/); // the series continues; the void number is not reused
    await expect(inA((tx) => tx.invoice.update({ where: { id: first }, data: { status: 'ISSUED' } }))).rejects.toThrow(/cannot go from/);
    await expect(inA((tx) => tx.invoice.update({ where: { id: second }, data: { totalIdr: 1n, subtotalIdr: 1n } }))).rejects.toThrow(/keeps its content/);
    await expect(inA((tx) => tx.invoice.update({ where: { id: second }, data: { number: 'HKP/INV/2026/00099' } }))).rejects.toThrow(/keeps its content/);
    await expect(inA((tx) => tx.invoice.delete({ where: { id: second } }))).rejects.toThrow();
    await expect(inA((tx) => tx.invoiceLine.deleteMany({ where: { invoiceId: second } }))).rejects.toThrow(/cannot change/);
    expect(await discardInvoice(ctx(), second)).toEqual({ ok: false, error: 'WRONG_STATE' });
    // Payment: the author cannot mark it, the amount is the total, the day is not in the future.
    const pay = { paidOn: today, paidAmountIdr: 2_500_000, paidRef: 'MUT-001' };
    expect(await markPaid(app, [A], { sub: ANNA, role: 'SUPER_ADMIN' }, second, pay)).toEqual({ ok: false, error: 'SAME_PERSON' });
    expect(await markPaid(app, [A], FIN2, second, { ...pay, paidAmountIdr: 1_000_000 })).toEqual({ ok: false, error: 'BAD_PAYMENT' });
    expect(await markPaid(app, [A], FIN2, second, { ...pay, paidOn: addDays(today, 2) })).toEqual({ ok: false, error: 'BAD_PAYMENT' });
    expect(await markPaid(app, [A], FIN2, second, { ...pay, paidRef: 'x' })).toEqual({ ok: false, error: 'BAD_PAYMENT' });
    expect(await markPaid(app, [A], FIN2, second, { ...pay, paidOn: `${today.slice(0, 4)}-02-30` })).toEqual({ ok: false, error: 'BAD_PAYMENT' });
    // The database refuses an impossible day too, past the service.
    await expect(inA((tx) => tx.$executeRawUnsafe(`UPDATE invoices SET status = 'PAID', paid_on = '${today.slice(0, 4)}-02-30', paid_amount_idr = total_idr, paid_ref = 'MUT-9', paid_marked_by = '${FIN2.sub}', paid_marked_at = now() WHERE id = '${second}'`))).rejects.toThrow();
    expect(await markPaid(app, [A], FIN2, second, pay)).toEqual({ ok: true, done: 'INVOICE_PAID', id: second });
    expect(await row(second)).toMatchObject({ status: 'PAID', paidRef: 'MUT-001', paidAmountIdr: 2_500_000n, paidMarkedBy: FIN2.sub });
    expect(await voidInvoice(app, [A], FIN, second, 'Terlambat')).toEqual({ ok: false, error: 'WRONG_STATE' });
    await expect(inA((tx) => tx.invoice.update({ where: { id: second }, data: { paidRef: 'lain' } }))).rejects.toThrow(/final/);
    // The database refuses a payer who is the author even past the service.
    await expect(db.superuser.$executeRawUnsafe(`UPDATE invoices SET paid_marked_by = created_by WHERE id = '${second}'`)).rejects.toThrow();
  });

  it('lets SUPER_ADMIN issue their own draft and records it on the row; a draft can be discarded', async () => {
    await world();
    const id = await draft(await prospect(addDays(today, -1)), 'BOOKING_FEE');
    expect(await issue(id, { sub: ANNA, role: 'SUPER_ADMIN' })).toMatchObject({ ok: true });
    expect(await row(id)).toMatchObject({ issuedBy: ANNA, issuedAsAdmin: true });
    await expect(db.superuser.$executeRawUnsafe(`UPDATE invoices SET issued_as_admin = false WHERE id = '${id}'`)).rejects.toThrow();
    const spare = await draft(await prospect(addDays(today, -1)), 'BOOKING_FEE');
    expect(await discardInvoice(ctx(), spare)).toEqual({ ok: true, done: 'INVOICE_DISCARDED', id: spare });
    expect(await db.superuser.invoiceLine.count({ where: { invoiceId: spare } })).toBe(0);
  });

  it('isolates by legal entity: another entity sees nothing, and nothing outside the scope', async () => {
    await world();
    const id = await draft(await prospect(addDays(today, -1)), 'BOOKING_FEE');
    expect(await withLegalEntities(app, [B], (tx) => tx.invoice.count())).toBe(0);
    expect(await withLegalEntities(app, [B], (tx) => tx.invoiceLine.count())).toBe(0);
    expect(await app.invoice.count()).toBe(0);
    expect(await withLegalEntities(app, [B], (tx) => tx.invoice.findUnique({ where: { id } }))).toBeNull();
    expect(await discardInvoice(ctx({ legalEntityIds: [B] }), id)).toEqual({ ok: false, error: 'NO_INVOICE' });
    expect(await issueInvoice(app, [B], FIN, { id: B, name: 'PT Lain' }, id, '')).toMatchObject({ ok: false });
    expect(await getInvoice(app, [B], id)).toBeNull();
  });

  it('keeps a prospect that owns an invoice out of the purge and out of a request to delete', async () => {
    await world();
    const kept = await prospect(addDays(today, -1));
    const gone = await prospect(addDays(today, -1));
    await draft(kept, 'BOOKING_FEE');
    await db.superuser.$executeRawUnsafe(`UPDATE prospects SET stage = 'LOST', lost_at = now() - interval '13 months', updated_at = now() - interval '13 months' WHERE id IN ('${kept}', '${gone}')`);
    expect(await requestPurge(ctx(), kept)).toEqual({ ok: false, error: 'HAS_INVOICE' });
    const n = await app.$queryRawUnsafe<{ n: number }[]>('SELECT crm_purge_expired() AS n');
    expect(n[0]!.n).toBe(1);
    expect(await db.superuser.prospect.count({ where: { id: kept } })).toBe(1);
    expect(await db.superuser.prospect.count({ where: { id: gone } })).toBe(0);
    // The database says no as well.
    await expect(db.superuser.prospect.delete({ where: { id: kept } })).rejects.toThrow();
  });

  it('keeps an in-process prospect with an invoice out of the no-news purge, and deletes the one without', async () => {
    await world();
    const kept = await prospect(addDays(today, -1));
    const gone = await prospect(addDays(today, -1));
    await draft(kept, 'BOOKING_FEE');
    await db.superuser.$executeRawUnsafe(`UPDATE prospects SET created_at = now() - interval '2 years' WHERE id IN ('${kept}', '${gone}')`);
    const n = await app.$queryRawUnsafe<{ n: number }[]>('SELECT crm_purge_expired() AS n');
    expect(n[0]!.n).toBe(1);
    expect(await db.superuser.prospect.count({ where: { id: kept } })).toBe(1);
    expect(await db.superuser.prospect.count({ where: { id: gone } })).toBe(0);
  });
});
