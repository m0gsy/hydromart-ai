import { describe, expect, it } from 'vitest';
import { checkStageMove, type StageMove } from './stages';

const move = (over: Partial<StageMove>): StageMove => ({
  from: 'NEW',
  to: 'CONTACTED',
  handedOn: null,
  today: '2026-12-31',
  ...over,
});

describe('checkStageMove', () => {
  it('goes forward to any later open stage', () => {
    expect(checkStageMove(move({}))).toBeNull();
    expect(checkStageMove(move({ from: 'NEW', to: 'CONSULTATION' }))).toBeNull();
  });

  it('refuses the same stage and leaving WON, LOST or ONBOARDING', () => {
    expect(checkStageMove(move({ from: 'NEW', to: 'NEW' }))).toBe('SAME_STAGE');
    for (const from of ['WON', 'LOST', 'ONBOARDING'] as const) {
      expect(checkStageMove(move({ from, to: 'NEW', note: 'x' }))).toBe('TERMINAL');
    }
  });

  it('goes back only with a note', () => {
    expect(checkStageMove(move({ from: 'QUALIFIED', to: 'CONTACTED' }))).toBe('NOTE_REQUIRED');
    expect(checkStageMove(move({ from: 'QUALIFIED', to: 'CONTACTED', note: '  ' }))).toBe('NOTE_REQUIRED');
    expect(checkStageMove(move({ from: 'QUALIFIED', to: 'CONTACTED', note: 'ragu' }))).toBeNull();
  });

  it('goes to LOST only with a reason, from any open stage', () => {
    expect(checkStageMove(move({ from: 'NEGOTIATION', to: 'LOST' }))).toBe('LOST_REASON_REQUIRED');
    expect(checkStageMove(move({ from: 'NEW', to: 'LOST', lostReason: ' ' }))).toBe('LOST_REASON_REQUIRED');
    expect(checkStageMove(move({ from: 'NEW', to: 'LOST', lostReason: 'modal kurang' }))).toBeNull();
  });

  it('leaves ONBOARDING to the depot.onboarded handler', () => {
    expect(checkStageMove(move({ from: 'NEGOTIATION', to: 'ONBOARDING' }))).toBe('ONBOARDING_SYSTEM_ONLY');
    expect(checkStageMove(move({ from: 'WON', to: 'ONBOARDING' }))).toBe('TERMINAL');
  });

  it('needs an ACTIVE prospectus handover from PRESENTATION on', () => {
    expect(checkStageMove(move({ from: 'CONSULTATION', to: 'PRESENTATION' }))).toBe('PROSPECTUS_REQUIRED');
    expect(checkStageMove(move({ from: 'PRESENTATION', to: 'NEGOTIATION' }))).toBe('PROSPECTUS_REQUIRED');
    expect(checkStageMove(move({ from: 'CONSULTATION', to: 'PRESENTATION', handedOn: '2026-12-01' }))).toBeNull();
    // Stepping back below PRESENTATION needs no handover, only the note.
    expect(checkStageMove(move({ from: 'NEGOTIATION', to: 'CONSULTATION', note: 'ulang' }))).toBeNull();
  });

  it('skips forward only among the early stages, and NEGOTIATION and WON come in order', () => {
    const h = '2026-12-01';
    expect(checkStageMove(move({ from: 'NEW', to: 'CONSULTATION' }))).toBeNull();
    expect(checkStageMove(move({ from: 'NEW', to: 'NEGOTIATION', handedOn: h }))).toBe('STAGE_ORDER');
    expect(checkStageMove(move({ from: 'CONSULTATION', to: 'NEGOTIATION', handedOn: h }))).toBe('STAGE_ORDER');
    expect(checkStageMove(move({ from: 'PRESENTATION', to: 'NEGOTIATION', handedOn: h }))).toBeNull();
    expect(checkStageMove(move({ from: 'NEGOTIATION', to: 'PRESENTATION', handedOn: h }))).toBe('NOTE_REQUIRED');
    expect(checkStageMove(move({ from: 'NEGOTIATION', to: 'PRESENTATION', handedOn: h, note: 'x' }))).toBeNull();
    for (const from of ['NEW', 'CONTACTED', 'QUALIFIED', 'CONSULTATION'] as const) {
      expect(checkStageMove(move({ from, to: 'WON', handedOn: h, agreementSignedOn: '2026-12-20' })), from).toBe('STAGE_ORDER');
    }
    expect(checkStageMove(move({ from: 'PRESENTATION', to: 'WON', handedOn: h, agreementSignedOn: '2026-12-20' }))).toBeNull();
  });

  describe('WON and the 14 day cooling-off', () => {
    const won = (over: Partial<StageMove>) => move({ from: 'NEGOTIATION', to: 'WON', handedOn: '2026-12-01', ...over });
    it('needs the prospectus and a date', () => {
      expect(checkStageMove(won({ handedOn: null, agreementSignedOn: '2026-12-20' }))).toBe('PROSPECTUS_REQUIRED');
      expect(checkStageMove(won({}))).toBe('AGREEMENT_DATE_REQUIRED');
      expect(checkStageMove(won({ agreementSignedOn: '15/12/2026' }))).toBe('AGREEMENT_DATE_INVALID');
      expect(checkStageMove(won({ agreementSignedOn: '2026-02-30' }))).toBe('AGREEMENT_DATE_INVALID');
    });
    it('allows day 14 and refuses day 13', () => {
      expect(checkStageMove(won({ agreementSignedOn: '2026-12-14' }))).toBe('COOLING_OFF_NOT_MET');
      expect(checkStageMove(won({ agreementSignedOn: '2026-12-15' }))).toBeNull();
    });
    it('counts calendar days across a month end', () => {
      const m = (signed: string) => won({ handedOn: '2026-11-20', agreementSignedOn: signed });
      expect(checkStageMove(m('2026-12-03'))).toBe('COOLING_OFF_NOT_MET');
      expect(checkStageMove(m('2026-12-04'))).toBeNull();
    });
    it('counts calendar days across a year end and a leap day', () => {
      const y = (signed: string) => won({ handedOn: '2026-12-25', agreementSignedOn: signed, today: '2027-06-01' });
      expect(checkStageMove(y('2027-01-07'))).toBe('COOLING_OFF_NOT_MET');
      expect(checkStageMove(y('2027-01-08'))).toBeNull();
      const leap = (signed: string) => won({ handedOn: '2028-02-20', agreementSignedOn: signed, today: '2028-06-01' });
      expect(checkStageMove(leap('2028-03-04'))).toBe('COOLING_OFF_NOT_MET');
      expect(checkStageMove(leap('2028-03-05'))).toBeNull();
    });
    it('refuses a date after today (WIB) and allows today', () => {
      expect(checkStageMove(won({ agreementSignedOn: '2027-01-01' }))).toBe('AGREEMENT_IN_FUTURE');
      expect(checkStageMove(won({ agreementSignedOn: '2026-12-31' }))).toBeNull();
    });
  });
});
