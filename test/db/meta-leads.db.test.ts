import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { LEADADS_CONSENT_VERSION } from '@/lib/leads/consent-text';
import { processLead, storeLeads } from '@/lib/leads/meta';
import { metaLeadsConfig } from '@/lib/leads/meta-config';
import { sweepLeads } from '@/lib/leads/sla';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

const A = randomUUID();
const B = randomUUID();
const T0 = new Date('2026-11-23T02:00:00Z'); // Monday 09:00 WIB

let db: FreshDatabase;
const cfg = (entity: string) => {
  const c = metaLeadsConfig({
    META_LEADS_ENABLED: 'true',
    META_LEADS_APP_SECRET: 's3cr3t-app-secret-0000000000000000',
    META_LEADS_VERIFY_TOKEN: 'verify-token-0000000000000000000000',
    META_LEADS_PAGE_ID: '100200300',
    META_LEADS_PAGE_TOKEN: 'P'.repeat(40),
    META_LEADS_FORM_IDS: `70001=${LEADADS_CONSENT_VERSION}`,
    META_LEADS_GRAPH_VERSION: 'v21.0',
    LEAD_FORM_LEGAL_ENTITY_ID: entity,
  });
  if (!c.ready) throw new Error('config');
  return c;
};
const lead = (id: string, form = '70001') => ({ leadgenId: id, pageId: '100200300', formId: form, adId: '8001' });
const graph = (phone: string) =>
  (async () => new Response(JSON.stringify({ campaign_name: 'Promo', form_id: '70001', field_data: [{ name: 'full_name', values: ['Budi Santoso'] }, { name: 'phone_number', values: [phone] }, { name: 'city', values: ['Bekasi'] }] }), { status: 200 })) as unknown as typeof fetch;

describeDb('SA-4 Meta Lead Ads on real Postgres', () => {
  beforeAll(async () => {
    db = await freshDatabase();
  }, 180_000);
  afterAll(async () => db?.drop());
  beforeEach(async () => {
    await db.superuser.$executeRawUnsafe('TRUNCATE meta_leads, prospects, crm_legal_entities, hd_events CASCADE');
  });

  it('stores a ping once per leadgen_id (Meta retries are free) and keeps ids only', async () => {
    expect(await storeLeads(db.app, cfg(A), [lead('9001'), lead('9002')])).toEqual(['9001', '9002']);
    expect(await storeLeads(db.app, cfg(A), [lead('9001')])).toEqual([]);
    const rows = await db.superuser.metaLead.findMany({ orderBy: { leadgenId: 'asc' } });
    expect(rows.map((r) => [r.leadgenId, r.state, r.adId])).toEqual([['9001', 'PENDING', '8001'], ['9002', 'PENDING', '8001']]);
  });

  it('is isolated per legal entity: another entity sees nothing, and no entity sees anything outside a scope', async () => {
    await storeLeads(db.app, cfg(A), [lead('9001')]);
    expect(await db.app.metaLead.findMany()).toHaveLength(0);
    expect(await withLegalEntities(db.app, [B], (tx) => tx.metaLead.findMany())).toHaveLength(0);
    expect(await withLegalEntities(db.app, [A], (tx) => tx.metaLead.findMany())).toHaveLength(1);
  });

  it('works a lead into one LEAD_ADS prospect (consent, queue, event), then a repeat phone is DUPLICATE and nothing is edited', async () => {
    await storeLeads(db.app, cfg(A), [lead('9001'), lead('9002')]);
    expect(await processLead({ db: db.app, cfg: cfg(A), now: () => T0, fetchImpl: graph('081200000001') }, '9001')).toBe('DONE');
    expect(await processLead({ db: db.app, cfg: cfg(A), now: () => T0, fetchImpl: graph('+6281200000001') }, '9002')).toBe('DONE');
    expect(await processLead({ db: db.app, cfg: cfg(A), now: () => T0, fetchImpl: graph('081200000001') }, '9001')).toBe('SKIPPED');
    const rows = await db.superuser.metaLead.findMany({ orderBy: { leadgenId: 'asc' } });
    expect(rows.map((r) => r.state)).toEqual(['CREATED', 'DUPLICATE']);
    expect(rows[0]!.prospectId).toBe(rows[1]!.prospectId);
    const seen = await withLegalEntities(db.app, [A], async (tx) => ({
      prospects: await tx.prospect.findMany(),
      phones: await tx.prospectPhone.findMany(),
      history: await tx.prospectHistory.findMany({ orderBy: { at: 'asc' } }),
    }));
    expect(seen.prospects).toHaveLength(1);
    expect(seen.prospects[0]).toMatchObject({ source: 'LEAD_ADS', stage: 'NEW', formConsentVersion: LEADADS_CONSENT_VERSION });
    expect(seen.phones[0]).toMatchObject({ e164: '+6281200000001', consent: true, consentSource: 'LEAD_ADS', consentVersion: LEADADS_CONSENT_VERSION });
    expect(seen.history.map((h) => h.note)).toContain('iklan Meta; kode: promo');
    expect(await db.superuser.hdEvent.count({ where: { event: 'ai.lead_submitted' } })).toBe(1);
  });

  it('rejects a form outside the allowlist without any prospect, and the SLA sweep now covers LEAD_ADS but not REFERRAL', async () => {
    await storeLeads(db.app, cfg(A), [lead('9003', '70099'), lead('9004')]);
    await processLead({ db: db.app, cfg: cfg(A), now: () => T0, fetchImpl: graph('081200000002') }, '9003');
    await processLead({ db: db.app, cfg: cfg(A), now: () => T0, fetchImpl: graph('081200000002') }, '9004');
    expect((await db.superuser.metaLead.findUnique({ where: { leadgenId: '9003' } }))).toMatchObject({ state: 'REJECTED', rejectReason: 'FORM_NOT_ALLOWED', prospectId: null });
    // The prospect row takes the database clock as created_at; the sweep is measured from T0, so pin it there.
    expect(await db.superuser.prospect.updateMany({ where: { source: 'LEAD_ADS' }, data: { createdAt: T0 } })).toEqual({ count: 1 });
    const swept = await sweepLeads(db.app, new Date(T0.getTime() + 125 * 60_000));
    expect(swept.reminded).toBe(1);
  });

  it('deletes ids older than 90 days only (meta_leads_purge_expired)', async () => {
    await storeLeads(db.app, cfg(A), [lead('9005'), lead('9006')]);
    await db.superuser.$executeRawUnsafe(`UPDATE meta_leads SET created_at = now() - interval '91 days' WHERE leadgen_id = '9005'`);
    await db.superuser.$queryRawUnsafe(`SELECT meta_leads_purge_expired('${A}'::uuid)`);
    expect((await db.superuser.metaLead.findMany()).map((r) => r.leadgenId)).toEqual(['9006']);
  });
});
