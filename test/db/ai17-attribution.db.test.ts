import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';

import type { PrismaClient } from '@/generated/prisma/client';
import { recordAttribution } from '@/lib/attribution/record';
import { sourceReport } from '@/lib/attribution/report';
import { createCampaign, issueCode, removeCode, saveSpend, setCodeStatus } from '@/lib/attribution/service';
import { createProspect, changeStage, type Ctx } from '@/lib/crm/service';
import { createIntake, formVia } from '@/lib/leads/intake';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

// AI-17a on real Postgres: one attribution per prospect written in the creation transaction, the constraints and triggers of
// the codes and the spend, FORCE RLS per legal entity and the cohort maths. CI is the proof.
const A = randomUUID();
const B = randomUUID();
const ANNA = randomUUID();

describeDb('AI-17a: attribution on real Postgres', () => {
  let db: FreshDatabase;
  let app: PrismaClient;
  beforeAll(async () => {
    process.env.ATTRIBUTION_ENABLED = 'true';
    db = await freshDatabase();
    app = db.app;
  }, 180_000);
  afterAll(async () => {
    delete process.env.ATTRIBUTION_ENABLED;
    await db?.drop();
  });
  beforeEach(async () => {
    process.env.ATTRIBUTION_ENABLED = 'true';
    // Campaigns, spend and its events stay (the events cannot be truncated, by design); each test registers codes of its own.
    await db.superuser.$executeRawUnsafe('TRUNCATE prospects, crm_legal_entities CASCADE');
  });

  const ctx = (entity = A): Ctx => ({ db: app, legalEntityIds: [entity], actor: ANNA });
  const lead = (phone: string, extra: Record<string, unknown> = {}) => ({
    fullName: 'Calon Satu',
    phone,
    city: 'Bogor',
    province: 'Jawa Barat',
    capitalRange: 'UNKNOWN' as const,
    locationOwnership: 'UNKNOWN' as const,
    startPlan: 'UNDECIDED' as const,
    src: null,
    ...extra,
  });
  const attributions = (entity = A) => withLegalEntities(app, [entity], (tx) => tx.leadAttribution.findMany());
  const campaign = async (code = `c-${randomUUID().slice(0, 8)}`) => {
    expect(await createCampaign(app, [A], ANNA, { code, name: 'Meta November', objective: 'LEAD_ADS' })).toEqual({ ok: true });
    return { id: (await app.adCampaign.findUniqueOrThrow({ where: { code } })).id, code };
  };

  it('writes the attribution inside the prospect transaction: a failing inTx leaves no prospect', async () => {
    await expect(
      createProspect(ctx(), {
        legalEntityId: A, fullName: 'Calon Dua', city: 'Bogor', source: 'FORM_WARALABA', phones: [{ number: '081234567801' }],
        inTx: async (tx, id) => {
          await recordAttribution(tx, A, id, { channel: 'FORM', srcCode: 'x-1' });
          throw new Error('boom');
        },
      }),
    ).rejects.toThrow('boom');
    expect(await withLegalEntities(app, [A], (tx) => tx.prospect.count())).toBe(0);
    expect(await attributions()).toHaveLength(0);
  });

  it('createIntake records one first-touch row; a repeat phone writes nothing and edits nothing', async () => {
    const first = await createIntake(app, A, lead('+6281234567811', { src: 'meta-nov' }) as never, new Date(), formVia('meta-nov', { channel: 'FORM', srcCode: 'meta-nov' }));
    expect(first.status).toBe('created');
    const again = await createIntake(app, A, lead('+6281234567811', { src: 'other' }) as never, new Date(), formVia('other', { channel: 'FORM', srcCode: 'other', ref: 'ab2cde' }));
    expect(again.status).toBe('repeat');
    const rows = await attributions();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ srcCode: 'meta-nov', sourceBand: 'DIRECT', channel: 'FORM' });
  });

  it('a registered campaign is AD; a referral code of the entity is REFERRAL and wins', async () => {
    const k = await campaign();
    expect(await issueCode(app, A, ANNA, { holderKind: 'STAFF', holderLabel: 'Sales Bekasi' })).toEqual({ ok: true });
    const code = await withLegalEntities(app, [A], (tx) => tx.referralCode.findFirstOrThrow());
    const p1 = await createIntake(app, A, lead('+6281234567812') as never, new Date(), formVia(k.code, { channel: 'FORM', srcCode: k.code }));
    const p2 = await createIntake(app, A, lead('+6281234567813') as never, new Date(), formVia(k.code, { channel: 'FORM', srcCode: k.code, ref: `REF-${code.code.toUpperCase()}` }));
    const rows = await attributions();
    expect(rows.find((r) => r.prospectId === (p1 as { prospectId: string }).prospectId)).toMatchObject({ campaignId: k.id, sourceBand: 'AD' });
    expect(rows.find((r) => r.prospectId === (p2 as { prospectId: string }).prospectId)).toMatchObject({ referralCodeId: code.id, campaignId: null, sourceBand: 'REFERRAL' });
  });

  it('registering a campaign later links the leads that came under its code (matchPending)', async () => {
    await createIntake(app, A, lead('+6281234567814') as never, new Date(), formVia('late-code', { channel: 'FORM', srcCode: 'late-code' }));
    expect((await attributions())[0]).toMatchObject({ campaignId: null, sourceBand: 'DIRECT' });
    const k = await campaign('late-code');
    expect((await attributions())[0]).toMatchObject({ campaignId: k.id, sourceBand: 'AD' });
  });

  it('refuses a second attribution for one prospect, a band with no matching code and a bad tag', async () => {
    const id = await createProspect(ctx(), { legalEntityId: A, fullName: 'Calon Tiga', city: 'Bogor', source: 'OTHER', phones: [{ number: '081234567821' }], inTx: (tx, pid) => recordAttribution(tx, A, pid, { channel: 'FORM' }) });
    if (!('prospectId' in id)) throw new Error('no prospect');
    await expect(withLegalEntities(app, [A], (tx) => recordAttribution(tx, A, id.prospectId, { channel: 'FORM' }))).rejects.toThrow();
    const insert = (cols: string) => db.superuser.$executeRawUnsafe(`INSERT INTO lead_attributions (prospect_id, legal_entity_id, channel, source_band ${cols})`);
    const p2 = await createProspect(ctx(), { legalEntityId: A, fullName: 'Calon Empat', city: 'Bogor', source: 'OTHER', phones: [{ number: '081234567822' }] });
    if (!('prospectId' in p2)) throw new Error('no prospect');
    const base = `VALUES ('${p2.prospectId}', '${A}', 'FORM'`;
    await expect(insert(`) ${base}, 'REFERRAL')`)).rejects.toThrow(); // REFERRAL needs a code
    await expect(insert(`) ${base}, 'AD')`)).rejects.toThrow(); // AD needs a campaign or Lead Ads
    await expect(insert(`, src_code) ${base}, 'DIRECT', 'Bad Tag')`)).rejects.toThrow();
    await expect(insert(`, meta_ad_id) ${base}, 'DIRECT', 'abc')`)).rejects.toThrow();
  });

  it('is isolated per legal entity: another entity sees none, and a query outside the scope sees none', async () => {
    await createIntake(app, A, lead('+6281234567831') as never, new Date(), formVia(null, { channel: 'FORM' }));
    expect(await attributions(A)).toHaveLength(1);
    expect(await attributions(B)).toHaveLength(0);
    expect(await app.leadAttribution.count()).toBe(0);
    expect(await issueCode(app, A, ANNA, { holderKind: 'OTHER', holderLabel: 'Panitia' })).toEqual({ ok: true });
    expect(await withLegalEntities(app, [B], (tx) => tx.referralCode.count())).toBe(0);
  });

  it('the attribution goes with its prospect (the retention purge cascades)', async () => {
    await createIntake(app, A, lead('+6281234567832') as never, new Date(), formVia(null, { channel: 'FORM' }));
    await db.superuser.$executeRawUnsafe('DELETE FROM prospects');
    expect(await db.superuser.$queryRawUnsafe<{ n: number }[]>('SELECT count(*)::int AS n FROM lead_attributions')).toEqual([{ n: 0 }]);
  });

  it('campaign codes: unique, and never the shape of a referral code, a video or an ad variant', async () => {
    await campaign('dup-1');
    expect(await createCampaign(app, [A], ANNA, { code: 'dup-1', name: 'Lagi', objective: 'FORMULIR' })).toEqual({ ok: false, error: 'CODE_TAKEN' });
    for (const code of ['ref-ab2cde', 'v-abc123', 'a-abc123']) {
      await expect(db.superuser.$executeRawUnsafe(`INSERT INTO ad_campaigns (code, name, objective, created_by) VALUES ('${code}', 'x', 'FORMULIR', '${ANNA}')`)).rejects.toThrow();
    }
  });

  it('referral codes: at most 2 per holder, a retired one is final, Hapus only after Cabut', async () => {
    const label = { holderKind: 'STAFF' as const, holderLabel: 'Sales Bekasi' };
    expect(await issueCode(app, A, ANNA, label)).toEqual({ ok: true });
    expect(await issueCode(app, A, ANNA, label)).toEqual({ ok: true });
    expect(await issueCode(app, A, ANNA, label)).toEqual({ ok: false, error: 'LIMIT' });
    const [one] = await withLegalEntities(app, [A], (tx) => tx.referralCode.findMany());
    expect(await removeCode(app, A, one!.id)).toEqual({ ok: false, error: 'NOT_RETIRED' });
    expect(await setCodeStatus(app, A, one!.id, 'RETIRED')).toEqual({ ok: true });
    await expect(withLegalEntities(app, [A], (tx) => tx.$executeRawUnsafe(`UPDATE referral_codes SET status = 'ACTIVE', retired_at = NULL WHERE id = '${one!.id}'`))).rejects.toThrow();
    await expect(withLegalEntities(app, [A], (tx) => tx.$executeRawUnsafe(`UPDATE referral_codes SET code = 'abcdef' WHERE id = '${one!.id}'`))).rejects.toThrow();
    expect(await issueCode(app, A, ANNA, label)).toEqual({ ok: true }); // a retired one no longer counts
    expect(await removeCode(app, A, one!.id)).toEqual({ ok: true });
    // a holder label may not carry a phone number, an email or a link
    for (const bad of ['Budi 081234567890', 'budi@x.id', 'http://x.id']) expect(await issueCode(app, A, ANNA, { holderKind: 'OTHER', holderLabel: bad })).toMatchObject({ ok: false });
  });

  it('deleting a retired code keeps the band of its attributions and drops only the link', async () => {
    expect(await issueCode(app, A, ANNA, { holderKind: 'OTHER', holderLabel: 'Panitia Bekasi' })).toEqual({ ok: true });
    const code = await withLegalEntities(app, [A], (tx) => tx.referralCode.findFirstOrThrow({ where: { holderLabel: 'Panitia Bekasi' } }));
    await createIntake(app, A, lead('+6281234567851') as never, new Date(), formVia(null, { channel: 'FORM', ref: code.code }));
    expect((await attributions())[0]).toMatchObject({ sourceBand: 'REFERRAL', referralCodeId: code.id });
    expect(await setCodeStatus(app, A, code.id, 'RETIRED')).toEqual({ ok: true });
    expect(await removeCode(app, A, code.id)).toEqual({ ok: true });
    expect((await attributions())[0]).toMatchObject({ sourceBand: 'REFERRAL', referralCodeId: null });
  });

  it('spend: one row per campaign, entity and month, replaced on save, every save kept as an event that nobody can change', async () => {
    const k = (await campaign()).id;
    expect(await saveSpend(app, A, ANNA, { campaignId: k, month: '2026-11', amountIdr: 1_000_000 })).toEqual({ ok: true });
    expect(await saveSpend(app, A, ANNA, { campaignId: k, month: '2026-11', amountIdr: 1_200_000 })).toEqual({ ok: true });
    const rows = await withLegalEntities(app, [A], (tx) => tx.adSpend.findMany({ where: { campaignId: k } }));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.amountIdr).toBe(1_200_000);
    const events = await withLegalEntities(app, [A], (tx) => tx.adSpendEvent.findMany({ where: { campaignId: k }, orderBy: { at: 'asc' } }));
    expect(events.map((e) => e.amountIdr)).toEqual([1_000_000, 1_200_000]);
    await expect(db.superuser.$executeRawUnsafe('UPDATE ad_spend_events SET amount_idr = 1')).rejects.toThrow();
    await expect(db.superuser.$executeRawUnsafe('DELETE FROM ad_spend_events')).rejects.toThrow();
    // another entity's spend for the same month is its own row, and A's is not visible to B
    expect(await saveSpend(app, B, ANNA, { campaignId: k, month: '2026-11', amountIdr: 5 })).toEqual({ ok: true });
    expect((await withLegalEntities(app, [B], (tx) => tx.adSpend.findMany({ where: { campaignId: k } }))).map((r) => r.amountIdr)).toEqual([5]);
    await expect(db.superuser.$executeRawUnsafe(`UPDATE ad_spend SET amount_idr = 2000000001`)).rejects.toThrow();
    await expect(db.superuser.$executeRawUnsafe(`UPDATE ad_spend SET month = '2026-13'`)).rejects.toThrow();
  });

  it('the cohort maths: WIB month edge, qualified survives LOST, cost per unit from the month spend', async () => {
    const k = await campaign();
    const make = async (phone: string, createdAt: string, src: string | null) => {
      const r = await createProspect(
        ctx(),
        { legalEntityId: A, fullName: 'Calon', city: 'Bogor', source: 'LEAD_ADS', phones: [{ number: phone }], createdAt: new Date(createdAt), inTx: (tx, id) => recordAttribution(tx, A, id, { channel: 'FORM', srcCode: src }) },
      );
      if (!('prospectId' in r)) throw new Error('no prospect');
      return r.prospectId;
    };
    // 23:30 WIB on 30 Nov is November; 00:30 WIB on 1 Dec is December, though both are 30 Nov in UTC.
    const nov1 = await make('081234567841', '2026-11-30T16:30:00Z', k.code);
    const nov2 = await make('081234567842', '2026-11-15T03:00:00Z', k.code);
    await make('081234567843', '2026-11-16T03:00:00Z', null);
    await make('081234567844', '2026-11-30T17:30:00Z', k.code); // December
    for (const change of [{ to: 'CONTACTED' }, { to: 'QUALIFIED' }, { to: 'LOST', lostReason: 'tidak jadi' }] as const) {
      const r = await changeStage(ctx(), nov1, change);
      if (!r.ok) throw new Error(`stage ${change.to}: ${JSON.stringify(r)}`);
    }
    await db.superuser.$executeRawUnsafe(`UPDATE prospects SET won_at = '2026-11-20T03:00:00Z' WHERE id = '${nov2}'`);
    expect(await saveSpend(app, A, ANNA, { campaignId: k.id, month: '2026-11', amountIdr: 1_000_000 })).toEqual({ ok: true });
    const rows = await sourceReport(app, [A], '2026-11');
    expect(rows.find((r) => r.key === `campaign:${k.id}`)).toMatchObject({ leads: 2, qualified: 2, won: 1, spend: 1_000_000, perLead: 500_000, perQualified: 500_000, perWon: 1_000_000 });
    expect(rows.find((r) => r.key === 'direct:')).toMatchObject({ leads: 1, qualified: 0, won: 0 });
    const dec = await sourceReport(app, [A], '2026-12');
    expect(dec.find((r) => r.key === `campaign:${k.id}`)).toMatchObject({ leads: 1, spend: null, perLead: null });
  });
});
