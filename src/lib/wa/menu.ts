import { COPY } from './copy';

/**
 * The fixed menu of number 2, as a pure function: `(state, text, now) -> reply, next state, action`.
 * Input is matched by code (a digit 1-4 or the exact words MENU, STATUS, DEPOT, CS), never guessed
 * and never an LLM. `reply` is null when the caller composes it from an action's result
 * (formatOrders, depot search) or has its own text (STOP, handoff).
 */
export type MenuNode = 'ROOT' | 'ORDER' | 'DEPOT_CITY' | 'HANDOFF_CONFIRM';
export type MenuState = { node: MenuNode; strikes: number; updatedAt: Date | null };
export type MenuAction =
  | { type: 'NONE' }
  | { type: 'ORDER_LOOKUP' }
  | { type: 'DEPOT_QUERY'; query: string }
  | { type: 'HANDOFF' }
  | { type: 'STOP' };
export type MenuResult = { reply: string | null; nextState: MenuState; action: MenuAction };

/** A session idle for longer starts again at ROOT with the greeting. */
export const IDLE_MS = 30 * 60_000;
export const START: MenuState = { node: 'ROOT', strikes: 0, updatedAt: null };

const CHOICE: Record<string, 1 | 2 | 3 | 4> = { '1': 1, STATUS: 1, '2': 2, DEPOT: 2, '3': 3, CS: 3, '4': 4 };

export function menu(state: MenuState, text: string, now: Date): MenuResult {
  const fresh = state.updatedAt === null || now.getTime() - state.updatedAt.getTime() > IDLE_MS;
  const node = fresh ? 'ROOT' : state.node;
  const strikes = fresh ? 0 : state.strikes;
  const at = (n: MenuNode, s = 0): MenuState => ({ node: n, strikes: s, updatedAt: now });
  const none: MenuAction = { type: 'NONE' };
  const input = text.normalize('NFKC').trim().toUpperCase();

  if (input === 'MENU') return { reply: COPY.rootMenu, nextState: at('ROOT'), action: none };
  if (node === 'DEPOT_CITY') {
    return input === ''
      ? { reply: COPY.depotAsk, nextState: at('DEPOT_CITY'), action: none }
      : { reply: null, nextState: at('ROOT'), action: { type: 'DEPOT_QUERY', query: text.trim() } };
  }
  switch (CHOICE[input]) {
    case 1:
      return { reply: null, nextState: at('ORDER'), action: { type: 'ORDER_LOOKUP' } };
    case 2:
      return { reply: COPY.depotAsk, nextState: at('DEPOT_CITY'), action: none };
    case 3:
      return { reply: null, nextState: at('HANDOFF_CONFIRM'), action: { type: 'HANDOFF' } };
    case 4:
      return { reply: null, nextState: at('ROOT'), action: { type: 'STOP' } };
  }
  // A first message, or one after an idle gap, gets the greeting; only a wrong answer to a menu counts a strike.
  if (fresh) return { reply: COPY.rootMenu, nextState: at('ROOT'), action: none };
  const struck = strikes + 1;
  return {
    reply: struck >= 2 ? `${COPY.notUnderstood}\n${COPY.secondStrike}` : COPY.notUnderstood,
    nextState: at('ROOT', struck),
    action: none,
  };
}
