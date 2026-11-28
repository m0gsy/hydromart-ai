import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';

import type { PrismaClient } from '@/generated/prisma/client';
import { accountToken, decideAccount, officialAccount, retireAccount, saveAccount, submitAccount, type AccountInput } from '@/lib/docs/accounts';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

vi.mock('@/lib/alarm', () => ({ sendAlarm: vi.fn(async () => true) }));
const { sendAlarm } = await import('@/lib/alarm');

// AI-25a on real Postgres: the official account register (second person, frozen authors and data, one APPROVED per
// entity, RLS per legal entity, the cross-entity pending list for the inbox). CI is the proof.
const A = randomUUID();
const B = randomUUID();
const ENTITY = { id: A, name: 'PT Hydromart Kelola Profesional' };
const FIN = { sub: randomUUID(), role: 'FINANCE' };
const BOSS = { sub: randomUUID(), role: 'DIREKTUR' };
const BOSS2 = { sub: randomUUID(), role: 'SUPER_ADMIN' };
const finance = { read: true, manage: false, stop: false, role: 'FINANCE' };
const direksi = { read: true, manage: true, stop: true, role: 'DIREKTUR' };
const input = (over: Partial<AccountInput> = {}): AccountInput => ({ bankName: 'Bank Contoh', accountNumber: '1234567890', accountHolder: 'PT Hydromart Kelola Profesional', evidenceRef: 'Surat bank 12/2026', evidenceSha256: '', effectiveFrom: '2026-12-01', ...over });

describeDb('AI-25a: official accounts on real Postgres', () => {
  let db: FreshDatabase;
  let app: PrismaClient;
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
    vi.clearAllMocks();
    await db.superuser.$executeRawUnsafe('TRUNCATE official_accounts, crm_legal_entities CASCADE');
  });

  const draft = async (over: Partial<AccountInput> = {}) => {
    const r = await saveAccount(app, [A], FIN, finance, ENTITY, '', input(over));
    if (!r.ok) throw new Error(r.error);
    return r.id;
  };
  const pending = async (over: Partial<AccountInput> = {}) => {
    const id = await draft(over);
    const r = await submitAccount(app, [A], FIN, finance, ENTITY, id);
    if (!r.ok) throw new Error(r.error);
    return id;
  };
  const tokenOf = async (id: string) => accountToken(await db.superuser.officialAccount.findUniqueOrThrow({ where: { id } }));
  const approve = async (id: string, who = BOSS) => decideAccount(app, [A], who, direksi, ENTITY, id, 'APPROVED', '', await tokenOf(id));
  const rawA = (sql: string) => withLegalEntities(app, [A], (tx) => tx.$executeRawUnsafe(sql));

  it('Finance writes, a different manager approves, and the alarm rings; only the approved account is official', async () => {
    const id = await pending();
    expect(await officialAccount(app, [A], A)).toBeNull();
    expect(await decideAccount(app, [A], { sub: FIN.sub, role: 'DIREKTUR' }, direksi, ENTITY, id, 'APPROVED', '', await tokenOf(id))).toEqual({ ok: false, error: 'SAME_PERSON' });
    expect(await approve(id)).toMatchObject({ ok: true, done: 'ACCOUNT_APPROVED' });
    expect(sendAlarm).toHaveBeenCalledTimes(1);
    expect(await officialAccount(app, [A], A)).toMatchObject({ id, bankName: 'Bank Contoh', accountNumber: '1234567890' });
  });

  it('a change is a new version: approving it retires the old one in the same transaction, one APPROVED per entity', async () => {
    const first = await pending();
    await approve(first);
    expect(await saveAccount(app, [A], FIN, finance, ENTITY, '', input({ accountNumber: '999999999' }))).toMatchObject({ ok: true }); // a draft beside an approved one is fine
    const second = (await db.superuser.officialAccount.findFirstOrThrow({ where: { status: 'DRAFT' } })).id;
    expect(await submitAccount(app, [A], FIN, finance, ENTITY, second)).toMatchObject({ ok: true });
    // The database alone: a second APPROVED row for the entity is refused while the first is still approved.
    await expect(db.superuser.$executeRawUnsafe(`UPDATE official_accounts SET status = 'APPROVED', approved_by = '${randomUUID()}', approved_at = now() WHERE id = '${second}'`)).rejects.toThrow(/one_approved/);
    expect(await approve(second, BOSS2)).toMatchObject({ ok: true });
    const rows = await db.superuser.officialAccount.findMany({ orderBy: { createdAt: 'asc' } });
    expect(rows.map((r) => r.status)).toEqual(['RETIRED', 'APPROVED']);
    expect(rows[0]!.retiredBy).toBe(BOSS2.sub);
    expect((await officialAccount(app, [A], A))!.accountNumber).toBe('999999999');
  });

  it('holds one unfinished version per entity, and a holder that is not the PT', async () => {
    await draft();
    expect(await saveAccount(app, [A], FIN, finance, ENTITY, '', input())).toEqual({ ok: false, error: 'OPEN_ACCOUNT' });
    expect(await saveAccount(app, [A], FIN, finance, ENTITY, '', input({ accountHolder: 'Budi Santoso' }))).toEqual({ ok: false, error: 'HOLDER_MISMATCH' });
  });

  it('refuses every second-person bypass at the database', async () => {
    const id = await pending();
    // The approver is the creator, submitter or last editor.
    await expect(db.superuser.$executeRawUnsafe(`UPDATE official_accounts SET status = 'APPROVED', approved_by = created_by, approved_at = now() WHERE id = '${id}'`)).rejects.toThrow(/second_person/);
    // One UPDATE nulling the author columns while approving.
    await expect(db.superuser.$executeRawUnsafe(`UPDATE official_accounts SET status = 'APPROVED', approved_by = '${randomUUID()}', approved_at = now(), submitted_by = NULL, last_edited_by = '${randomUUID()}' WHERE id = '${id}'`)).rejects.toThrow();
    // Swapping the creator to the approver in the same UPDATE.
    const boss = randomUUID();
    await expect(db.superuser.$executeRawUnsafe(`UPDATE official_accounts SET status = 'APPROVED', approved_by = '${boss}', approved_at = now(), created_by = '${boss}' WHERE id = '${id}'`)).rejects.toThrow(/keeps its authors/);
    await expect(db.superuser.$executeRawUnsafe(`UPDATE official_accounts SET created_by = NULL WHERE id = '${id}'`)).rejects.toThrow();
    // Skipping a step, and rewriting the number after submission.
    await expect(db.superuser.$executeRawUnsafe(`UPDATE official_accounts SET account_number = '55555' WHERE id = '${id}'`)).rejects.toThrow(/keeps its data/);
    expect((await db.superuser.officialAccount.findUniqueOrThrow({ where: { id } })).status).toBe('PENDING');
  });

  it('freezes an approved version: no edit, no delete, no step back', async () => {
    const id = await pending();
    await approve(id);
    await expect(rawA(`UPDATE official_accounts SET account_holder = 'Budi Santoso' WHERE id = '${id}'`)).rejects.toThrow(/keeps its data/);
    await expect(rawA(`UPDATE official_accounts SET status = 'DRAFT' WHERE id = '${id}'`)).rejects.toThrow(/cannot go from/);
    await expect(rawA(`UPDATE official_accounts SET approved_by = '${randomUUID()}' WHERE id = '${id}'`)).rejects.toThrow(/keeps its approval/);
    await expect(rawA(`DELETE FROM official_accounts WHERE id = '${id}'`)).rejects.toThrow(/never deleted/);
  });

  it('a stale decision, a rejection and a retirement', async () => {
    const id = await pending();
    const stale = await tokenOf(id);
    expect(await decideAccount(app, [A], BOSS, direksi, ENTITY, id, 'REJECTED', 'Nomor tidak cocok', '')).toMatchObject({ ok: true, done: 'ACCOUNT_REJECTED' });
    expect(await decideAccount(app, [A], BOSS, direksi, ENTITY, id, 'APPROVED', '', stale)).toEqual({ ok: false, error: 'WRONG_STATE' });
    expect(await submitAccount(app, [A], FIN, finance, ENTITY, id)).toMatchObject({ ok: true });
    expect(await decideAccount(app, [A], BOSS, direksi, ENTITY, id, 'APPROVED', '', stale)).toEqual({ ok: false, error: 'STALE' });
    await approve(id);
    expect(await retireAccount(app, [A], BOSS2, direksi, ENTITY, id)).toMatchObject({ ok: true, done: 'ACCOUNT_RETIRED' });
    expect(sendAlarm).toHaveBeenCalledTimes(2);
    expect(await officialAccount(app, [A], A)).toBeNull();
  });

  it('is isolated per legal entity, and the inbox list sees every entity without an account number', async () => {
    const id = await pending();
    expect(await officialAccount(app, [B], A)).toBeNull();
    expect(await withLegalEntities(app, [B], (tx) => tx.officialAccount.count())).toBe(0);
    expect(await app.officialAccount.count()).toBe(0); // outside withLegalEntities: nothing
    await expect(saveAccount(app, [B], FIN, finance, ENTITY, '', input())).resolves.toEqual({ ok: false, error: 'NO_ENTITY' });
    const list = await app.$queryRaw<Record<string, unknown>[]>`SELECT * FROM official_accounts_pending()`;
    expect(list.map((r) => r.id)).toEqual([id]);
    expect(Object.keys(list[0]!).sort()).toEqual(['bank_name', 'created_at', 'id', 'legal_entity_id', 'submitted_at']);
  });
});
