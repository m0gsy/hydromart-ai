import { describe, expect, it } from 'vitest';
import { COPY } from './copy';
import { IDLE_MS, menu, type MenuNode, type MenuState, START } from './menu';

const NOW = new Date('2026-11-29T03:00:00Z');
const state = (node: MenuNode, strikes = 0, ageMs = 60_000): MenuState => ({ node, strikes, updatedAt: new Date(NOW.getTime() - ageMs) });
const ROOTS: MenuNode[] = ['ROOT', 'ORDER', 'HANDOFF_CONFIRM'];

describe('menu', () => {
  it.each(ROOTS)('from %s: the digits and the words pick the same branch', (node) => {
    for (const [inputs, action, next] of [
      [['1'], { type: 'ORDER_START' }, 'ROOT'],
      [['2', 'status', ' Status '], { type: 'ORDER_LOOKUP' }, 'ORDER'],
      [['4', 'cs', 'CS'], { type: 'HANDOFF' }, 'HANDOFF_CONFIRM'],
      [['5'], { type: 'STOP' }, 'ROOT'],
    ] as const) {
      for (const text of inputs) {
        const r = menu(state(node), text, NOW);
        expect(r.action, text).toEqual(action);
        expect(r.reply).toBeNull();
        expect(r.nextState).toEqual({ node: next, strikes: 0, updatedAt: NOW });
      }
    }
    for (const text of ['3', 'depot', 'Depot']) {
      const r = menu(state(node), text, NOW);
      expect(r).toEqual({ reply: COPY.depotAsk, nextState: { node: 'DEPOT_CITY', strikes: 0, updatedAt: NOW }, action: { type: 'NONE' } });
    }
  });

  it('MENU returns to the root from every node, strikes cleared', () => {
    for (const node of ['ROOT', 'ORDER', 'DEPOT_CITY', 'HANDOFF_CONFIRM'] as const) {
      expect(menu(state(node, 2), 'menu', NOW)).toEqual({ reply: COPY.rootMenu, nextState: { node: 'ROOT', strikes: 0, updatedAt: NOW }, action: { type: 'NONE' } });
    }
  });

  it('takes any text in DEPOT_CITY as the search, trimmed, and goes back to ROOT', () => {
    expect(menu(state('DEPOT_CITY'), '  Bekasi 3 ', NOW)).toEqual({
      reply: null,
      nextState: { node: 'ROOT', strikes: 0, updatedAt: NOW },
      action: { type: 'DEPOT_QUERY', query: 'Bekasi 3' },
    });
    // even a digit is a place name there
    expect(menu(state('DEPOT_CITY'), '3', NOW).action).toEqual({ type: 'DEPOT_QUERY', query: '3' });
    expect(menu(state('DEPOT_CITY'), '   ', NOW).reply).toBe(COPY.depotAsk);
  });

  it('counts a strike per wrong answer and adds the CS hint from the second', () => {
    const first = menu(state('ROOT'), 'apa kabar', NOW);
    expect(first.reply).toBe(COPY.notUnderstood);
    expect(first.nextState.strikes).toBe(1);
    const second = menu(first.nextState, '9', NOW);
    expect(second.reply).toBe(`${COPY.notUnderstood}\n${COPY.secondStrike}`);
    expect(second.nextState.strikes).toBe(2);
    expect(menu(second.nextState, 'x', NOW).nextState.strikes).toBe(3);
    // a right answer clears them
    expect(menu(second.nextState, '1', NOW).nextState.strikes).toBe(0);
    // no free-text guessing: "status pesanan" is not STATUS
    expect(menu(state('ROOT'), 'status pesanan', NOW).action).toEqual({ type: 'NONE' });
  });

  it('greets a first message and an idle one instead of scolding, and restarts at ROOT', () => {
    expect(menu(START, 'halo', NOW)).toEqual({ reply: COPY.rootMenu, nextState: { node: 'ROOT', strikes: 0, updatedAt: NOW }, action: { type: 'NONE' } });
    const idle = menu(state('DEPOT_CITY', 2, IDLE_MS + 1), 'Bekasi', NOW);
    expect(idle.reply).toBe(COPY.rootMenu);
    expect(idle.action).toEqual({ type: 'NONE' });
    // exactly 30 minutes is still the same session
    expect(menu(state('DEPOT_CITY', 0, IDLE_MS), 'Bekasi', NOW).action).toEqual({ type: 'DEPOT_QUERY', query: 'Bekasi' });
    // an idle session still honours a real choice
    expect(menu(state('ROOT', 2, IDLE_MS + 1), '4', NOW).action).toEqual({ type: 'HANDOFF' });
  });
});
