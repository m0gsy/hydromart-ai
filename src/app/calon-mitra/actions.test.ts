import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ME = '11111111-1111-4111-8111-111111111111';
const ENTITY = '3f1e2d4c-8b7a-4f60-9e21-5c4b3a291807';
const PID = '5a5a5a5a-5a5a-4a5a-8a5a-5a5a5a5a5a5a';

vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));
vi.mock('@/lib/auth/session', () => ({ requireSession: vi.fn(async () => ({ sub: ME, role: 'MARKETING', depotId: null, exp: 0, token: 'jwt' })) }));
vi.mock('@/lib/db', () => ({ prisma: { tag: 'db' } }));
const access = vi.fn();
vi.mock('@/lib/crm/access', () => ({ crmAccess: (...a: unknown[]) => access(...a) }));
const svc = {
  createProspect: vi.fn(),
  changeStage: vi.fn(),
  assignPic: vi.fn(),
  addFollowUp: vi.fn(),
  completeFollowUp: vi.fn(),
  addNote: vi.fn(),
  recordProspectus: vi.fn(),
  requestProspectusCorrection: vi.fn(),
  decideProspectusCorrection: vi.fn(),
  setChecklistItem: vi.fn(),
  setPhoneConsent: vi.fn(),
  withdrawConsent: vi.fn(),
  requestPurge: vi.fn(),
  setAssessment: vi.fn(),
  overrideLabel: vi.fn(),
  updateDetails: vi.fn(),
};
vi.mock('@/lib/crm/service', () => svc);
const { createDraft } = vi.hoisted(() => ({ createDraft: vi.fn() }));
const { fetchLegacy, importLegacy } = vi.hoisted(() => ({ fetchLegacy: vi.fn(), importLegacy: vi.fn() }));
vi.mock('@/lib/crm/legacy', () => ({ fetchLegacy, importLegacy }));
vi.mock('@/lib/crm/draft-service', () => ({ createDraft }));
const settings = { setThresholds: vi.fn(), setSourceCost: vi.fn(), setPoints: vi.fn() };
vi.mock('@/lib/crm/settings', () => settings);
const { saveSimulation } = vi.hoisted(() => ({ saveSimulation: vi.fn() }));
vi.mock('@/lib/crm/simulation', () => ({ saveSimulation }));
vi.mock('@/lib/area/read', async () => {
  const { buildAssumptions } = await import('@/lib/area/assumptions');
  return { getAssumptions: vi.fn(async () => buildAssumptions(null, null, [])) };
});

const actions = await import('./actions');
const { DEFAULT_POINTS } = await import('@/lib/crm/score');

/** The points form of the setelan page, as posted: p_<factor>_<OPTION>. */
const pointsForm = (over: Record<string, string> = {}) => {
  const fields: Record<string, string> = { legalEntityId: ENTITY };
  for (const [factor, options] of Object.entries(DEFAULT_POINTS)) for (const [option, points] of Object.entries(options)) fields[`p_${factor}_${option}`] = String(points);
  return form({ ...fields, ...over });
};

const full = (over = {}) => ({ kind: 'full', settings: false, legalEntities: [{ id: ENTITY, name: 'PT Satu' }], ...over });
const form = (fields: Record<string, string | Blob>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
const go = async (p: Promise<void>) => (await p.then(() => 'no redirect', (e: Error) => e.message)).replace(/^REDIRECT /, '');

beforeEach(() => {
  vi.clearAllMocks();
  access.mockResolvedValue(full());
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('the file of actions', () => {
  it('exports only async functions: SWC refuses anything else in a use server file', async () => {
    const { readFileSync } = await import('node:fs');
    const source = readFileSync(new URL('./actions.ts', import.meta.url), 'utf8');
    const exported = source.split(String.fromCharCode(10)).filter((l) => l.startsWith('export '));
    expect(exported.length).toBeGreaterThan(15);
    expect(exported.filter((l) => !/^export async function |^export const [A-Za-z]+ = async [(]/.test(l))).toEqual([]);
    for (const name of Object.keys(actions)) expect((actions as Record<string, unknown>)[name]).toBeInstanceOf(Function);
    for (const fn of Object.values(actions)) expect((fn as { constructor: { name: string } }).constructor.name).toBe('AsyncFunction');
  });
});

describe('who may write', () => {
  it.each([
    ['no capability', { kind: 'none', reason: 'no-capability' }],
    ['no legal entity', { kind: 'none', reason: 'no-legal-entity' }],
    ['aggregate only', { kind: 'aggregate', legalEntities: [{ id: ENTITY, name: 'x' }] }],
    ['hydromart not answering', { kind: 'unavailable' }],
  ])('refuses every action for %s, and calls no service', async (_n, answer) => {
    access.mockResolvedValue(answer);
    expect(await go(actions.changeStageAction(form({ id: PID, to: 'CONTACTED' })))).toBe(`/calon-mitra/${PID}?e=FORBIDDEN`);
    expect(await go(actions.createProspectAction(form({ fullName: 'A B' })))).toBe('/calon-mitra/baru?e=FORBIDDEN');
    expect(await go(actions.purgeAction(form({ id: PID, confirm: 'on' })))).toBe(`/calon-mitra/${PID}?e=FORBIDDEN`);
    expect(await go(actions.setCostAction(form({})))).toBe('/calon-mitra/setelan?e=FORBIDDEN');
    for (const fn of [...Object.values(svc), ...Object.values(settings)]) expect(fn).not.toHaveBeenCalled();
  });

  it('lets only settings access change the thresholds', async () => {
    settings.setThresholds.mockResolvedValue({ ok: true });
    const f = form({ legalEntityId: ENTITY, hotMin: '75', warmMin: '45' });
    expect(await go(actions.setThresholdsAction(f))).toBe('/calon-mitra/setelan?e=FORBIDDEN');
    access.mockResolvedValue(full({ settings: true }));
    expect(await go(actions.setThresholdsAction(f))).toBe('/calon-mitra/setelan?ok=settings');
    expect(settings.setThresholds).toHaveBeenCalledWith(expect.objectContaining({ actor: ME, legalEntityIds: [ENTITY] }), { legalEntityId: ENTITY, hotMin: 75, warmMin: 45 });
  });
});

describe('a new calon mitra', () => {
  const lead = { fullName: 'Budi', city: 'Bogor', phone_0: '0812-3456-7890', consent_0: 'on', phone_1: '', phone_2: '0813 1111 2222', capitalRange: 'R100_250M', source: 'REFERRAL', pic: '' };

  it('takes the numbers with their own consent, the person from the session, and closed values only', async () => {
    svc.createProspect.mockResolvedValue({ ok: true, prospectId: PID });
    expect(await go(actions.createProspectAction(form({ ...lead, legalEntityId: ENTITY })))).toBe(`/calon-mitra/${PID}?ok=created`);
    const [ctx, input] = svc.createProspect.mock.calls[0] as unknown as [{ actor: string }, Record<string, unknown>];
    expect(ctx.actor).toBe(ME);
    expect(input).toMatchObject({
      legalEntityId: ENTITY,
      fullName: 'Budi',
      capitalRange: 'R100_250M',
      source: 'REFERRAL',
      phones: [{ number: '0812-3456-7890', consent: { source: 'SALES', version: '2026-11-23' } }, { number: '0813 1111 2222', consent: undefined }],
    });
    expect(input.picAccountId).toBeUndefined();
  });

  it('ignores a value outside the closed lists', async () => {
    svc.createProspect.mockResolvedValue({ ok: true, prospectId: PID });
    await go(actions.createProspectAction(form({ ...lead, capitalRange: 'RICH', source: 'x' })));
    expect(svc.createProspect.mock.calls[0]?.[1]).toMatchObject({ capitalRange: undefined, source: 'OTHER' });
  });

  it('sends a duplicate to the existing calon mitra, and a refusal back to the form as a code', async () => {
    svc.createProspect.mockResolvedValueOnce({ ok: false, duplicateOf: PID });
    expect(await go(actions.createProspectAction(form(lead)))).toBe(`/calon-mitra/baru?dup=${PID}`);
    svc.createProspect.mockResolvedValueOnce({ ok: false, error: 'PHONE_INVALID' });
    expect(await go(actions.createProspectAction(form(lead)))).toBe('/calon-mitra/baru?e=PHONE_INVALID');
  });

  it('turns a throw into FAILED, without a word of the data in the log', async () => {
    svc.createProspect.mockRejectedValue(Object.assign(new Error('secret Budi 0812'), { name: 'PrismaClientKnownRequestError' }));
    expect(await go(actions.createProspectAction(form(lead)))).toBe('/calon-mitra/baru?e=FAILED');
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('Budi');
  });
});

describe('on one calon mitra', () => {
  it('changes the stage and carries a refusal and its date back', async () => {
    svc.changeStage.mockResolvedValueOnce({ ok: true });
    expect(await go(actions.changeStageAction(form({ id: PID, to: 'PRESENTATION' })))).toBe(`/calon-mitra/${PID}?ok=stage`);
    svc.changeStage.mockResolvedValueOnce({ ok: false, error: 'COOLING_OFF_NOT_MET', earliestOn: '2027-01-14' });
    expect(await go(actions.changeStageAction(form({ id: PID, to: 'WON', agreementSignedOn: '2026-12-31' })))).toBe(
      `/calon-mitra/${PID}?e=COOLING_OFF_NOT_MET&d=2027-01-14`,
    );
    expect(await go(actions.changeStageAction(form({ id: PID, to: 'MYSTERY' })))).toBe(`/calon-mitra/${PID}?e=INVALID`);
  });

  it('comes back to the board only for a safe next address, else to the calon mitra', async () => {
    svc.changeStage.mockResolvedValue({ ok: true });
    expect(await go(actions.changeStageAction(form({ id: PID, to: 'CONTACTED', next: '/calon-mitra?stage=NEW&q=Sri%20W' })))).toBe('/calon-mitra?stage=NEW&q=Sri%20W&ok=stage');
    for (const next of ['//evil.com', 'https://x', '/calon-mitra//evil.com', '/calon-mitra?x=//y', '/other']) {
      expect(await go(actions.changeStageAction(form({ id: PID, to: 'CONTACTED', next })))).toBe(`/calon-mitra/${PID}?ok=stage`);
    }
    svc.changeStage.mockResolvedValueOnce({ ok: false, error: 'COOLING_OFF_NOT_MET', earliestOn: '2027-01-14' });
    expect(await go(actions.changeStageAction(form({ id: PID, to: 'WON', next: '/calon-mitra' })))).toBe('/calon-mitra?e=COOLING_OFF_NOT_MET&d=2027-01-14');
  });

  it('keeps a malformed id out of the redirect path', async () => {
    svc.changeStage.mockResolvedValue({ ok: false, error: 'INVALID' });
    expect(await go(actions.changeStageAction(form({ id: '../x', to: 'NEW' })))).toBe('/calon-mitra?e=INVALID');
  });

  it('reads a follow-up time as WIB', async () => {
    svc.addFollowUp.mockResolvedValue({ ok: true });
    await go(actions.addFollowUpAction(form({ id: PID, dueAt: '2026-12-01T09:30', note: 'telepon' })));
    const due = (svc.addFollowUp.mock.calls[0] as unknown as [unknown, string, { dueAt: Date }])[2].dueAt;
    expect(due.toISOString()).toBe('2026-12-01T02:30:00.000Z');
  });

  it('hashes the PDF on the server and hands the service the SHA-256, never the file', async () => {
    svc.recordProspectus.mockResolvedValue({ ok: true });
    const body = '%PDF-1.7 isi prospektus';
    const f = form({ id: PID, handedOn: '2026-12-01', versionLabel: 'v1', receiptRef: 'WA-1', pdf: new File([body], 'p.pdf', { type: 'application/pdf' }) });
    expect(await go(actions.recordProspectusAction(f))).toBe(`/calon-mitra/${PID}?ok=prospectus`);
    const handover = (svc.recordProspectus.mock.calls[0] as unknown as [unknown, string, Record<string, unknown>])[2];
    expect(handover).toEqual({ handedOn: '2026-12-01', versionLabel: 'v1', receiptRef: 'WA-1', sha256: createHash('sha256').update(body).digest('hex') });
  });

  it('refuses a file that is not a PDF, for the handover and for a correction', async () => {
    const f = () => form({ id: PID, handedOn: '2026-12-01', versionLabel: 'v1', receiptRef: 'r', pdf: new File(['MZ'], 'p.pdf') });
    expect(await go(actions.recordProspectusAction(f()))).toBe(`/calon-mitra/${PID}?e=PDF_INVALID`);
    expect(await go(actions.requestCorrectionAction(f()))).toBe(`/calon-mitra/${PID}?e=PDF_INVALID`);
    expect(svc.recordProspectus).not.toHaveBeenCalled();
  });

  it('decides a correction as the session person', async () => {
    svc.decideProspectusCorrection.mockResolvedValue({ ok: false, error: 'SAME_PERSON' });
    expect(await go(actions.decideCorrectionAction(form({ id: PID, handoverId: PID, decision: 'approve' })))).toBe(`/calon-mitra/${PID}?e=SAME_PERSON`);
    expect(svc.decideProspectusCorrection).toHaveBeenCalledWith(expect.objectContaining({ actor: ME }), PID, true);
  });

  it('gives and withdraws consent', async () => {
    svc.setPhoneConsent.mockResolvedValue({ ok: true });
    svc.withdrawConsent.mockResolvedValue({ ok: true });
    await go(actions.setConsentAction(form({ id: PID, phoneId: PID, give: '1' })));
    await go(actions.setConsentAction(form({ id: PID, phoneId: PID, give: '0' })));
    expect(svc.setPhoneConsent).toHaveBeenCalledTimes(1);
    expect(svc.withdrawConsent).toHaveBeenCalledTimes(1);
  });

  it('deletes on request only with the confirmation, and goes back to the list', async () => {
    svc.requestPurge.mockResolvedValue({ ok: true });
    expect(await go(actions.purgeAction(form({ id: PID })))).toBe(`/calon-mitra/${PID}?e=INVALID`);
    expect(svc.requestPurge).not.toHaveBeenCalled();
    expect(await go(actions.purgeAction(form({ id: PID, confirm: 'on' })))).toBe('/calon-mitra?ok=purged');
    svc.requestPurge.mockResolvedValue({ ok: false, error: 'PROSPECT_SIGNED' });
    expect(await go(actions.purgeAction(form({ id: PID, confirm: 'on' })))).toBe(`/calon-mitra/${PID}?e=PROSPECT_SIGNED`);
  });
});

describe('the score', () => {
  it('saves the assessment from closed lists, and the manual label with its note', async () => {
    svc.setAssessment.mockResolvedValue({ ok: true });
    svc.overrideLabel.mockResolvedValue({ ok: true });
    expect(await go(actions.setAssessmentAction(form({ id: PID, seriousness: 'HIGH', responsiveness: 'FAST' })))).toBe(`/calon-mitra/${PID}?ok=assessment`);
    expect(svc.setAssessment).toHaveBeenCalledWith(expect.anything(), PID, { seriousness: 'HIGH', responsiveness: 'FAST' });
    expect(await go(actions.setAssessmentAction(form({ id: PID, seriousness: 'EXTREME', responsiveness: 'FAST' })))).toBe(`/calon-mitra/${PID}?e=INVALID`);
    expect(await go(actions.overrideLabelAction(form({ id: PID, label: 'HOT', note: 'sudah transfer DP' })))).toBe(`/calon-mitra/${PID}?ok=override`);
    expect(svc.overrideLabel).toHaveBeenLastCalledWith(expect.anything(), PID, 'HOT', 'sudah transfer DP');
    await go(actions.overrideLabelAction(form({ id: PID, label: '', note: 'kembali ke skor' })));
    expect(svc.overrideLabel).toHaveBeenLastCalledWith(expect.anything(), PID, null, 'kembali ke skor');
    expect(await go(actions.overrideLabelAction(form({ id: PID, label: 'LUKEWARM', note: 'x' })))).toBe(`/calon-mitra/${PID}?e=INVALID`);
  });

  it('lets only settings access save or reset the points, as the whole table', async () => {
    settings.setPoints.mockResolvedValue({ ok: true });
    expect(await go(actions.setPointsAction(pointsForm()))).toBe('/calon-mitra/setelan?e=FORBIDDEN');
    expect(await go(actions.resetPointsAction(form({ legalEntityId: ENTITY })))).toBe('/calon-mitra/setelan?e=FORBIDDEN');
    access.mockResolvedValue(full({ settings: true }));
    expect(await go(actions.setPointsAction(pointsForm({ p_modal_OVER_1B: '12' })))).toBe('/calon-mitra/setelan?ok=points');
    const saved = (settings.setPoints.mock.calls[0] as unknown as [unknown, { points: { modal: Record<string, number> } }])[1];
    expect(saved.points.modal.OVER_1B).toBe(12);
    expect(saved.points.modal.UNKNOWN).toBe(0);
    expect(await go(actions.resetPointsAction(form({ legalEntityId: ENTITY })))).toBe('/calon-mitra/setelan?ok=pointsreset');
    expect(settings.setPoints).toHaveBeenLastCalledWith(expect.anything(), { legalEntityId: ENTITY, points: null });
  });

  it.each([
    ['a point above 20', { p_modal_OVER_1B: '21' }],
    ['a fraction', { p_lokasi_OWNED: '7.5' }],
    ['a negative number', { p_waktu_M1_3: '-1' }],
    ['text', { p_respons_FAST: 'tinggi' }],
    ['an empty field', { p_keseriusan_HIGH: '' }],
  ])('refuses %s without saving anything', async (_n, over) => {
    access.mockResolvedValue(full({ settings: true }));
    expect(await go(actions.setPointsAction(pointsForm(over)))).toBe('/calon-mitra/setelan?e=POINTS_INVALID');
    expect(settings.setPoints).not.toHaveBeenCalled();
  });
});

describe('Ubah data', () => {
  const fields = { id: PID, fullName: ' Budi ', city: 'Depok', province: '', occupation: 'Dokter', packageInterest: '', capitalRange: 'OVER_1B', locationOwnership: 'OWNED', startPlan: 'M1_3', source: 'REFERRAL' };
  it('passes the data on with the closed lists checked, and goes back to the prospect', async () => {
    svc.updateDetails.mockResolvedValue({ ok: true });
    expect(await go(actions.updateDetailsAction(form(fields)))).toBe(`/calon-mitra/${PID}?ok=details`);
    expect(svc.updateDetails).toHaveBeenCalledWith(expect.objectContaining({ actor: ME }), PID, expect.objectContaining({ fullName: 'Budi', capitalRange: 'OVER_1B', source: 'REFERRAL', province: '' }));
  });
  it('refuses a value outside the lists, and a person without full access', async () => {
    expect(await go(actions.updateDetailsAction(form({ ...fields, capitalRange: 'RICH' })))).toBe(`/calon-mitra/${PID}?e=INVALID`);
    expect(await go(actions.updateDetailsAction(form({ ...fields, source: 'x' })))).toBe(`/calon-mitra/${PID}?e=INVALID`);
    expect(svc.updateDetails).not.toHaveBeenCalled();
    access.mockResolvedValue({ kind: 'aggregate', legalEntities: [{ id: ENTITY, name: 'x' }] });
    expect(await go(actions.updateDetailsAction(form(fields)))).toBe(`/calon-mitra/${PID}?e=FORBIDDEN`);
  });
});

describe('the legacy import', () => {
  const counts = { total: 12, imported: 3, alreadyImported: 1, noPhone: 2, duplicatePhone: 1, invalid: 1, expiredNoConsent: 4, failed: 1, remaining: 3 };
  it('reads the applications again from hydromart, imports them into the chosen entity, and shows the counts as numbers', async () => {
    access.mockResolvedValue(full({ settings: true }));
    fetchLegacy.mockResolvedValue({ kind: 'ok', apps: [{ id: PID }], dropped: 2, truncated: false });
    importLegacy.mockResolvedValue(counts);
    expect(await go(actions.importLegacyAction(form({ legalEntityId: ENTITY, apps: 'tampered' })))).toBe('/calon-mitra/setelan?ok=import&t=12&n=3&a=1&p=2&d=1&x=2&e=4&r=3&z=2');
    expect(fetchLegacy).toHaveBeenCalledWith('jwt');
    expect(importLegacy).toHaveBeenCalledWith(expect.objectContaining({ actor: ME }), ENTITY, [{ id: PID }]);
  });
  it('is for settings access only', async () => {
    expect(await go(actions.importLegacyAction(form({ legalEntityId: ENTITY })))).toBe('/calon-mitra/setelan?e=FORBIDDEN');
    access.mockResolvedValue({ kind: 'aggregate', legalEntities: [{ id: ENTITY, name: 'x' }] });
    expect(await go(actions.importLegacyAction(form({ legalEntityId: ENTITY })))).toBe('/calon-mitra/setelan?e=FORBIDDEN');
    expect(fetchLegacy).not.toHaveBeenCalled();
    expect(importLegacy).not.toHaveBeenCalled();
  });
  it('imports nothing when hydromart cannot be read or refuses, and says so', async () => {
    access.mockResolvedValue(full({ settings: true }));
    for (const read of [{ kind: 'unavailable' }, { kind: 'forbidden' }]) {
      fetchLegacy.mockResolvedValueOnce(read);
      expect(await go(actions.importLegacyAction(form({ legalEntityId: ENTITY })))).toBe('/calon-mitra/setelan?e=LEGACY_UNAVAILABLE');
    }
    expect(importLegacy).not.toHaveBeenCalled();
  });
  it('turns a throw into FAILED', async () => {
    access.mockResolvedValue(full({ settings: true }));
    fetchLegacy.mockResolvedValue({ kind: 'ok', apps: [], dropped: 0 });
    importLegacy.mockRejectedValue(Object.assign(new Error('Budi 0812'), { name: 'PrismaClientKnownRequestError' }));
    expect(await go(actions.importLegacyAction(form({ legalEntityId: ENTITY })))).toBe('/calon-mitra/setelan?e=FAILED');
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('Budi');
  });
});

describe('the draft depot', () => {
  it('sends the person token, the prospect and the proposed name, and says it was sent', async () => {
    createDraft.mockResolvedValue({ ok: true, draftId: PID });
    expect(await go(actions.createDraftAction(form({ id: PID, proposedName: 'Depot Bogor' })))).toBe(`/calon-mitra/${PID}?ok=draft`);
    expect(createDraft).toHaveBeenCalledWith(expect.objectContaining({ actor: ME }), 'jwt', PID, 'Depot Bogor');
  });
  it('carries a refusal and the earliest day back as codes', async () => {
    createDraft.mockResolvedValueOnce({ ok: false, error: 'COOLING_OFF_NOT_MET', earliestOn: '2027-01-14' });
    expect(await go(actions.createDraftAction(form({ id: PID, proposedName: 'Depot Bogor' })))).toBe(`/calon-mitra/${PID}?e=COOLING_OFF_NOT_MET&d=2027-01-14`);
    createDraft.mockResolvedValueOnce({ ok: false, error: 'DRAFT_BUSY' });
    expect(await go(actions.createDraftAction(form({ id: PID, proposedName: 'Depot Bogor' })))).toBe(`/calon-mitra/${PID}?e=DRAFT_BUSY`);
  });
  it('is refused for anyone without full access', async () => {
    access.mockResolvedValue({ kind: 'aggregate', legalEntities: [{ id: ENTITY, name: 'x' }] });
    expect(await go(actions.createDraftAction(form({ id: PID, proposedName: 'Depot Bogor' })))).toBe(`/calon-mitra/${PID}?e=FORBIDDEN`);
    expect(createDraft).not.toHaveBeenCalled();
  });
});

describe('the weekly cost', () => {
  it('is a write for full access and is refused for aggregate and for none', async () => {
    const f = form({ legalEntityId: ENTITY, weekStart: '2026-12-01', source: 'LEAD_ADS', amountIdr: '1000' });
    for (const answer of [{ kind: 'aggregate', legalEntities: [{ id: ENTITY, name: 'x' }] }, { kind: 'none', reason: 'no-capability' }]) {
      access.mockResolvedValue(answer);
      expect(await go(actions.setCostAction(f))).toBe('/calon-mitra/setelan?e=FORBIDDEN');
    }
    expect(settings.setSourceCost).not.toHaveBeenCalled();
    access.mockResolvedValue(full());
    settings.setSourceCost.mockResolvedValue({ ok: true });
    expect(await go(actions.setCostAction(f))).toBe('/calon-mitra/setelan?ok=cost');
  });

  it('takes a whole number of rupiah and a closed source', async () => {
    settings.setSourceCost.mockResolvedValue({ ok: true });
    const base = { legalEntityId: ENTITY, weekStart: '2026-12-01', source: 'LEAD_ADS' };
    expect(await go(actions.setCostAction(form({ ...base, amountIdr: '150000' })))).toBe('/calon-mitra/setelan?ok=cost');
    expect(await go(actions.setCostAction(form({ ...base, amountIdr: '1.5' })))).toBe('/calon-mitra/setelan?e=INVALID');
    expect(await go(actions.setCostAction(form({ ...base, source: 'X', amountIdr: '1' })))).toBe('/calon-mitra/setelan?e=INVALID');
    expect(settings.setSourceCost).toHaveBeenCalledTimes(1);
  });
});

describe('saveSimulationAction (AI-16)', () => {
  const post = (over: Record<string, string> = {}) => form({ id: PID, package: 'OWNER', gallonsPerDay: '300', shareGrosir: '0', shareAgen: '0', shareDepot: '100', ...over });

  it('forbids a person without full access and writes nothing', async () => {
    access.mockResolvedValue({ kind: 'aggregate', legalEntities: [] });
    expect(await go(actions.saveSimulationAction(post()))).toBe(`/calon-mitra/${PID}?e=FORBIDDEN`);
    expect(saveSimulation).not.toHaveBeenCalled();
  });

  it('recomputes from the posted inputs only: a forged results field is never read', async () => {
    saveSimulation.mockResolvedValue({ ok: true, runId: 'r' });
    expect(await go(actions.saveSimulationAction(post({ results: '{"paybackMonth":1}', paybackMonth: '1' })))).toBe(`/calon-mitra/${PID}?ok=simulation`);
    const [ctx, id, a, input] = saveSimulation.mock.calls[0] as [{ actor: string }, string, { version: number | null }, Record<string, unknown>];
    expect(ctx.actor).toBe(ME);
    expect(id).toBe(PID);
    expect(a.version).toBeNull();
    expect(input).toEqual({ package: 'OWNER', gallonsPerDay: 300, shareGrosir: 0, shareAgen: 0, shareDepot: 100, investmentIdr: null });
  });

  it('passes a refusal back as its code', async () => {
    saveSimulation.mockResolvedValue({ ok: false, error: 'SIM_INPUT_INVALID' });
    expect(await go(actions.saveSimulationAction(post({ shareDepot: '99' })))).toBe(`/calon-mitra/${PID}?e=SIM_INPUT_INVALID`);
  });
});
