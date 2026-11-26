import type { ProspectStage } from '@/generated/prisma/client';
import { addDays } from '@/lib/read/format';

/** The open stages, in order. WON, LOST and ONBOARDING are not on the way, they are the end. */
export const OPEN_STAGES = ['NEW', 'CONTACTED', 'QUALIFIED', 'CONSULTATION', 'PRESENTATION', 'NEGOTIATION'] as const;
const CLOSED = ['WON', 'LOST', 'ONBOARDING'] as const;
/** Days between handing the prospectus over and signing the agreement. */
export const COOLING_OFF_DAYS = 14;

export type StageError =
  | 'SAME_STAGE'
  | 'TERMINAL' // WON, LOST and ONBOARDING are not left by hand
  | 'ONBOARDING_SYSTEM_ONLY' // set only by the depot.onboarded handler (AI-13d)
  | 'NOTE_REQUIRED' // a step back needs a note
  | 'LOST_REASON_REQUIRED'
  | 'PROSPECTUS_REQUIRED' // PRESENTATION and later need an ACTIVE handover
  | 'AGREEMENT_DATE_REQUIRED'
  | 'AGREEMENT_DATE_INVALID'
  | 'AGREEMENT_IN_FUTURE'
  | 'COOLING_OFF_NOT_MET';

export type StageMove = {
  from: ProspectStage;
  to: ProspectStage;
  note?: string | null;
  lostReason?: string | null;
  /** WIB day the ACTIVE prospectus was handed over, null when there is none. */
  handedOn: string | null;
  agreementSignedOn?: string | null;
  /** Today in WIB, YYYY-MM-DD. */
  today: string;
};

const blank = (s: string | null | undefined) => !s || s.trim() === '';
const isDay = (s: string) => /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(s) && addDays(s, 0) === s;
const openIndex = (s: ProspectStage) => (OPEN_STAGES as readonly string[]).indexOf(s);

/**
 * Whether a stage change is allowed: null when it is, otherwise why not. Forward to any later
 * open stage; backward only with a note; any open stage to LOST only with a reason. From
 * PRESENTATION on, an ACTIVE prospectus handover must exist; WON also needs the agreement signed
 * at least 14 calendar days after the handover and not after today.
 */
export function checkStageMove(m: StageMove): StageError | null {
  if (m.from === m.to) return 'SAME_STAGE';
  if ((CLOSED as readonly string[]).includes(m.from)) return 'TERMINAL';
  if (m.to === 'ONBOARDING') return 'ONBOARDING_SYSTEM_ONLY';
  if (m.to === 'LOST') return blank(m.lostReason) ? 'LOST_REASON_REQUIRED' : null;
  if (m.to === 'WON') {
    if (m.handedOn === null) return 'PROSPECTUS_REQUIRED';
    if (blank(m.agreementSignedOn)) return 'AGREEMENT_DATE_REQUIRED';
    const signed = m.agreementSignedOn as string;
    if (!isDay(signed)) return 'AGREEMENT_DATE_INVALID';
    if (signed > m.today) return 'AGREEMENT_IN_FUTURE';
    return signed < addDays(m.handedOn, COOLING_OFF_DAYS) ? 'COOLING_OFF_NOT_MET' : null;
  }
  const back = openIndex(m.to) < openIndex(m.from);
  if (back && blank(m.note)) return 'NOTE_REQUIRED';
  if (openIndex(m.to) >= openIndex('PRESENTATION') && m.handedOn === null) return 'PROSPECTUS_REQUIRED';
  return null;
}
