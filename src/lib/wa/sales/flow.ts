import type { CapitalRange, LocationOwnership, StartPlan } from '@/generated/prisma/client';
import { workingMinutesBetween } from '@/lib/leads/sla';
import { nameOk, placeOk } from '@/lib/leads/schema';
import type { InteractiveSpec } from '../meta';
import { CAPITAL_ROWS, LOCATION_BUTTONS, SALES_COPY as C, START_ROWS } from './copy';

/**
 * SA-2: the fixed qualification flow of number 3, as a pure function like the menu of number 2:
 * `(state, input, now) -> replies, next state, action`. Fixed code only, no LLM: an answer is a
 * button id, a digit or an exact label, never guessed. The only free text is the name and the
 * city, and each is checked by the same rule the public form uses (no link, no address, a place).
 * The caller stores the next state, sends the replies and does the action.
 */
export type Step = 'NEW' | 'GREET' | 'NAME' | 'CITY' | 'CAPITAL' | 'LOCATION' | 'START' | 'MARKETING' | 'DONE' | 'HANDOFF';
export type Answers = { name: string | null; city: string | null; capital: CapitalRange | null; location: LocationOwnership | null; start: StartPlan | null };
export type SalesState = { step: Step; strikes: number; updatedAt: Date | null; answers: Answers; consentAt: Date | null };
/** What the person sent: typed text, or the fixed id of a button or list row they tapped. */
export type Input = { text: string | null; replyId: string | null };
export type Out = { kind: 'TEXT'; text: string } | { kind: 'INTERACTIVE'; interactive: InteractiveSpec };
/** FINISH: make the prospect from the answers; HANDOFF: pass the chat to Sales with no prospect (too little to make one). */
export type SalesAction = { type: 'NONE' } | { type: 'FINISH'; marketing: boolean } | { type: 'HANDOFF' };
export type SalesResult = { replies: Out[]; next: SalesState; action: SalesAction };

/** A greeting that has waited this long is sent again. */
export const IDLE_MS = 30 * 60_000;
export const EMPTY: Answers = { name: null, city: null, capital: null, location: null, start: null };
export const START_STATE: SalesState = { step: 'NEW', strikes: 0, updatedAt: null, answers: EMPTY, consentAt: null };

const text = (t: string): Out => ({ kind: 'TEXT', text: t });
const keysOf = <K extends string>(table: Record<K, string>) => Object.keys(table) as K[];
const CAPITALS = keysOf(CAPITAL_ROWS);
const LOCATIONS = keysOf(LOCATION_BUTTONS);
const STARTS = keysOf(START_ROWS);

/** What the person is asked at `step`. */
export function prompt(step: Step): Out {
  const buttons = (rows: { id: string; title: string }[], t: string): Out => ({ kind: 'INTERACTIVE', interactive: { type: 'buttons', text: t, buttons: rows } });
  switch (step) {
    case 'NAME':
      return text(C.askName);
    case 'CITY':
      return text(C.askCity);
    case 'CAPITAL':
      return { kind: 'INTERACTIVE', interactive: { type: 'list', text: C.askCapital, button: C.askCapitalButton, rows: CAPITALS.map((k) => ({ id: `opt:cap:${k}`, title: CAPITAL_ROWS[k] })) } };
    case 'LOCATION':
      return buttons(LOCATIONS.map((k) => ({ id: `opt:loc:${k}`, title: LOCATION_BUTTONS[k] })), C.askLocation);
    case 'START':
      return { kind: 'INTERACTIVE', interactive: { type: 'list', text: C.askStart, button: C.askStartButton, rows: STARTS.map((k) => ({ id: `opt:start:${k}`, title: START_ROWS[k] })) } };
    case 'MARKETING':
      return buttons([{ id: 'opt:mkt:yes', title: C.marketingButtons.yes }, { id: 'opt:mkt:no', title: C.marketingButtons.no }], C.askMarketing);
    default:
      return buttons([{ id: 'opt:go', title: C.greetingButtons.go }, { id: 'opt:no', title: C.greetingButtons.no }], C.greeting);
  }
}

const norm = (t: string | null): string => (t ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toUpperCase();

/** The key a tap, a digit (1-based, in list order) or an exact label names; null when it names none. */
function choose<K extends string>(keys: readonly K[], labels: Record<K, string>, group: string, input: Input, word: string): K | null {
  if (input.replyId !== null) {
    const id = input.replyId.startsWith(`opt:${group}:`) ? input.replyId.slice(`opt:${group}:`.length) : '';
    return (keys as readonly string[]).includes(id) ? (id as K) : null;
  }
  if (/^[0-9]{1,2}$/.test(word)) return keys[Number(word) - 1] ?? null;
  return keys.find((k) => labels[k].toUpperCase() === word) ?? null;
}

/** Whether Sales is at work now (Monday to Saturday 08:00-17:00 WIB, the lead SLA's working time). ponytail: a minute probe, as number 2's. */
const inHours = (now: Date): boolean => workingMinutesBetween(now, new Date(now.getTime() + 60_000)) > 0;

export function salesStep(state: SalesState, input: Input, now: Date): SalesResult {
  const word = norm(input.text);
  const none: SalesAction = { type: 'NONE' };
  const move = (step: Step, over: Partial<SalesState> = {}): SalesState => ({ ...state, step, strikes: 0, updatedAt: now, ...over });
  const idle = state.updatedAt === null || now.getTime() - state.updatedAt.getTime() > IDLE_MS;

  // MENU starts over (nothing agreed to yet); a first message, or a greeting nobody answered for a while, gets the greeting.
  if (word === 'MENU' || state.step === 'NEW' || (state.step === 'GREET' && idle)) {
    return { replies: [prompt('GREET')], next: { step: 'GREET', strikes: 0, updatedAt: now, answers: EMPTY, consentAt: null }, action: none };
  }
  if (state.step === 'DONE' || state.step === 'HANDOFF') return { replies: [], next: state, action: none };

  const wrong = (): SalesResult => {
    const strikes = state.strikes + 1;
    const a = state.answers;
    // Two wrong answers in a row: Sales takes over with what exists. Nothing exists before the person agreed (GREET).
    if (strikes >= 2 && state.step !== 'GREET') {
      if (state.consentAt && a.name && a.city) return { replies: [text(C.secondStrike)], next: move('DONE', { strikes }), action: { type: 'FINISH', marketing: false } };
      return { replies: [text(C.secondStrike)], next: move('HANDOFF', { strikes }), action: { type: 'HANDOFF' } };
    }
    return { replies: [text(C.notUnderstood), prompt(state.step)], next: { ...state, strikes, updatedAt: now }, action: none };
  };
  const ask = (step: Step, over: Partial<SalesState>, action: SalesAction = none): SalesResult => ({ replies: [prompt(step)], next: move(step, over), action });
  const withAnswer = (a: Partial<Answers>) => ({ answers: { ...state.answers, ...a } });
  const value = (input.text ?? '').trim().replace(/\s+/g, ' ');

  switch (state.step) {
    case 'GREET': {
      if (input.replyId === 'opt:go' || (input.replyId === null && ['LANJUT', 'YA', 'SETUJU', '1'].includes(word))) return ask('NAME', { consentAt: now });
      if (input.replyId === 'opt:no' || (input.replyId === null && ['TIDAK', '2'].includes(word))) return { replies: [text(C.declined)], next: { ...START_STATE, updatedAt: now }, action: none };
      return wrong();
    }
    case 'NAME':
      return input.replyId === null && nameOk(value) ? ask('CITY', withAnswer({ name: value })) : wrong();
    case 'CITY':
      return input.replyId === null && placeOk(value) ? ask('CAPITAL', withAnswer({ city: value })) : wrong();
    case 'CAPITAL': {
      const k = choose(CAPITALS, CAPITAL_ROWS, 'cap', input, word);
      return k ? ask('LOCATION', withAnswer({ capital: k })) : wrong();
    }
    case 'LOCATION': {
      const k = choose(LOCATIONS, LOCATION_BUTTONS, 'loc', input, word);
      return k ? ask('START', withAnswer({ location: k })) : wrong();
    }
    case 'START': {
      const k = choose(STARTS, START_ROWS, 'start', input, word);
      return k ? ask('MARKETING', withAnswer({ start: k })) : wrong();
    }
    case 'MARKETING': {
      const yes = input.replyId === 'opt:mkt:yes' || (input.replyId === null && ['BOLEH', 'YA', '1'].includes(word));
      const no = input.replyId === 'opt:mkt:no' || (input.replyId === null && ['TIDAK USAH', 'TIDAK', '2'].includes(word));
      if (!yes && !no) return wrong();
      return { replies: [text(inHours(now) ? C.doneInHours : C.doneOutside)], next: move('DONE'), action: { type: 'FINISH', marketing: yes } };
    }
  }
}
