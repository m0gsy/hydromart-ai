import { describe, expect, it } from 'vitest';
import { interactiveError } from '../meta';
import { SALES_COPY as C } from './copy';
import { EMPTY, IDLE_MS, prompt, salesStep, START_STATE, type Input, type SalesResult, type SalesState, type Step } from './flow';

// Tuesday 2026-12-01 10:00 WIB (Sales at work), and Sunday 2026-11-29 10:00 WIB (not).
const IN_HOURS = new Date('2026-12-01T03:00:00Z');
const SUNDAY = new Date('2026-11-29T03:00:00Z');
const tap = (replyId: string): Input => ({ text: null, replyId });
const say = (text: string): Input => ({ text, replyId: null });
const at = (step: Step, over: Partial<SalesState> = {}, now = IN_HOURS): SalesState => ({ ...START_STATE, step, updatedAt: new Date(now.getTime() - 60_000), consentAt: now, ...over });
const textOf = (r: SalesResult) => r.replies.map((o) => (o.kind === 'TEXT' ? o.text : o.interactive.text));

describe('prompts', () => {
  it.each(['GREET', 'CAPITAL', 'LOCATION', 'START', 'MARKETING'] as const)('%s fits Meta limits and has unique fixed ids', (step) => {
    const out = prompt(step);
    expect(out.kind).toBe('INTERACTIVE');
    if (out.kind === 'INTERACTIVE') expect(interactiveError(out.interactive)).toBeNull();
  });
  it('asks the capital as a list of five, the location as three buttons, the start as a list of five', () => {
    const rows = (s: Step) => {
      const o = prompt(s);
      return o.kind === 'INTERACTIVE' ? (o.interactive.type === 'list' ? o.interactive.rows.map((r) => r.id) : o.interactive.type === 'buttons' ? o.interactive.buttons.map((b) => b.id) : []) : [];
    };
    expect(rows('CAPITAL')).toEqual(['opt:cap:UNDER_100M', 'opt:cap:R100_250M', 'opt:cap:R250_500M', 'opt:cap:R500M_1B', 'opt:cap:OVER_1B']);
    expect(rows('LOCATION')).toEqual(['opt:loc:OWNED', 'opt:loc:RENTED', 'opt:loc:NONE']);
    expect(rows('START')).toEqual(['opt:start:WITHIN_1M', 'opt:start:M1_3', 'opt:start:M3_6', 'opt:start:OVER_6M', 'opt:start:UNDECIDED']);
  });
});

describe('the first message and the consent', () => {
  it('answers a first message, whatever it says, with the greeting and its two buttons', () => {
    for (const input of [say('halo'), say('1'), tap('opt:go'), say('berapa harganya?')]) {
      const r = salesStep(START_STATE, input, IN_HOURS);
      expect(r.replies).toEqual([prompt('GREET')]);
      expect(r.next).toMatchObject({ step: 'GREET', consentAt: null });
      expect(r.action).toEqual({ type: 'NONE' });
    }
  });
  it.each([[tap('opt:go')], [say('Lanjut')], [say(' ya ')], [say('1')]])('%j is the consent: it asks for the name and stamps the moment', (input) => {
    const r = salesStep(at('GREET', { consentAt: null }), input, IN_HOURS);
    expect(r.next).toMatchObject({ step: 'NAME', consentAt: IN_HOURS, strikes: 0 });
    expect(textOf(r)).toEqual([C.askName]);
  });
  it.each([[tap('opt:no')], [say('tidak')], [say('2')]])('%j declines: nothing is kept and the next message starts again', (input) => {
    const r = salesStep(at('GREET', { consentAt: null }), input, IN_HOURS);
    expect(textOf(r)).toEqual([C.declined]);
    expect(r.next).toMatchObject({ step: 'NEW', consentAt: null, answers: EMPTY });
  });
  it('sends the greeting again after a quiet half hour, and keeps it while the person is still answering', () => {
    const old = at('GREET', { consentAt: null, updatedAt: new Date(IN_HOURS.getTime() - IDLE_MS - 1) });
    expect(salesStep(old, say('halo?'), IN_HOURS).replies).toEqual([prompt('GREET')]);
    const fresh = at('GREET', { consentAt: null, updatedAt: new Date(IN_HOURS.getTime() - IDLE_MS + 1000) });
    expect(textOf(salesStep(fresh, say('halo?'), IN_HOURS))).toEqual([C.notUnderstood, C.greeting]);
  });
  it('never hands off before the person agreed: wrong answers at the greeting only repeat it', () => {
    let s = at('GREET', { consentAt: null });
    for (let i = 0; i < 4; i++) {
      const r = salesStep(s, say('apa ini'), IN_HOURS);
      expect(r.action).toEqual({ type: 'NONE' });
      expect(textOf(r)).toEqual([C.notUnderstood, C.greeting]);
      s = r.next;
    }
  });
});

describe('the questions', () => {
  it('walks the happy path by taps and ends with FINISH carrying the marketing answer', () => {
    let s = salesStep(START_STATE, say('halo'), IN_HOURS).next;
    const steps: [Input, Step][] = [
      [tap('opt:go'), 'NAME'],
      [say('  Budi   Santoso '), 'CITY'],
      [say('Bekasi'), 'CAPITAL'],
      [tap('opt:cap:R100_250M'), 'LOCATION'],
      [tap('opt:loc:RENTED'), 'START'],
      [tap('opt:start:M1_3'), 'MARKETING'],
    ];
    for (const [input, next] of steps) {
      const r = salesStep(s, input, IN_HOURS);
      expect(r.next.step).toBe(next);
      expect(r.action).toEqual({ type: 'NONE' });
      s = r.next;
    }
    expect(s.answers).toEqual({ name: 'Budi Santoso', city: 'Bekasi', capital: 'R100_250M', location: 'RENTED', start: 'M1_3' });
    const end = salesStep(s, tap('opt:mkt:yes'), IN_HOURS);
    expect(end.action).toEqual({ type: 'FINISH', marketing: true });
    expect(end.next.step).toBe('DONE');
    expect(textOf(end)).toEqual([C.doneInHours]);
    expect(salesStep(s, tap('opt:mkt:no'), IN_HOURS).action).toEqual({ type: 'FINISH', marketing: false });
  });
  it('promises nothing outside working hours', () => {
    expect(textOf(salesStep(at('MARKETING', { answers: { ...EMPTY, name: 'Budi', city: 'Bekasi' } }, SUNDAY), tap('opt:mkt:yes'), SUNDAY))).toEqual([C.doneOutside]);
  });
  it.each([
    ['CAPITAL', say('3'), 'capital', 'R250_500M'],
    ['CAPITAL', say('di atas rp1 miliar'), 'capital', 'OVER_1B'],
    ['LOCATION', say('2'), 'location', 'RENTED'],
    ['LOCATION', say('Belum punya lokasi'), 'location', 'NONE'],
    ['START', say('5'), 'start', 'UNDECIDED'],
    ['START', say('1 sampai 3 bulan'), 'start', 'M1_3'],
  ] as const)('reads %s answer %j as text, the webhook fallback', (step, input, key, value) => {
    const r = salesStep(at(step), input, IN_HOURS);
    expect(r.next.answers[key]).toBe(value);
    expect(r.next.strikes).toBe(0);
  });
  it.each([[say('boleh')], [say('1')], [say('ya')]])('reads %j at the marketing question as yes', (input) => {
    expect(salesStep(at('MARKETING'), input, IN_HOURS).action).toEqual({ type: 'FINISH', marketing: true });
  });
  it.each([[say('tidak usah')], [say('2')], [say('Tidak')]])('reads %j at the marketing question as no', (input) => {
    expect(salesStep(at('MARKETING'), input, IN_HOURS).action).toEqual({ type: 'FINISH', marketing: false });
  });
  it('refuses a tap of another question, a digit past the list and an unknown id', () => {
    for (const [step, input] of [
      ['CAPITAL', tap('opt:loc:OWNED')],
      ['CAPITAL', say('6')],
      ['CAPITAL', say('0')],
      ['LOCATION', tap('opt:loc:UNKNOWN')],
      ['START', tap('opt:start:../x')],
      ['MARKETING', tap('opt:go')],
    ] as const) {
      const r = salesStep(at(step), input, IN_HOURS);
      expect(r.next.step, `${step} ${JSON.stringify(input)}`).toBe(step);
      expect(r.next.strikes).toBe(1);
    }
  });
});

describe('the name and the city', () => {
  it.each([
    ['a'],
    ['x'.repeat(121)],
    ['www.hydromart.id'],
    ['https://wa.me/62812'],
    ['budi@mail.id'],
    ['Budi​Santoso'],
    [''],
  ])('refuses the name %j', (name) => {
    const r = salesStep(at('NAME'), say(name), IN_HOURS);
    expect(r.next).toMatchObject({ step: 'NAME', strikes: 1 });
    expect(r.next.answers.name).toBeNull();
    expect(textOf(r)).toEqual([C.notUnderstood, C.askName]);
  });
  it('refuses a tapped button as a name', () => {
    expect(salesStep(at('NAME'), tap('opt:go'), IN_HOURS).next.strikes).toBe(1);
  });
  it.each([['12345'], ['Bekasi.com'], ['x'.repeat(81)], ['http://a.id'], ['']])('refuses the city %j', (city) => {
    expect(salesStep(at('CITY', { answers: { ...EMPTY, name: 'Budi' } }), say(city), IN_HOURS).next).toMatchObject({ step: 'CITY', strikes: 1 });
  });
  it('takes a place name with punctuation', () => {
    expect(salesStep(at('CITY', { answers: { ...EMPTY, name: 'Budi' } }), say("Kab. Bekasi (Cikarang)"), IN_HOURS).next).toMatchObject({ step: 'CAPITAL', answers: { city: 'Kab. Bekasi (Cikarang)' } });
  });
});

describe('two wrong answers in a row', () => {
  const named = { ...EMPTY, name: 'Budi', city: 'Bekasi' };
  it('hand the chat to Sales with what exists: a prospect when there is a name and a city', () => {
    const one = salesStep(at('CAPITAL', { answers: named }), say('mungkin'), IN_HOURS);
    expect(one.action).toEqual({ type: 'NONE' });
    expect(textOf(one)).toEqual([C.notUnderstood, C.askCapital]);
    const two = salesStep(one.next, say('entahlah'), IN_HOURS);
    expect(two.action).toEqual({ type: 'FINISH', marketing: false });
    expect(two.next.step).toBe('DONE');
    expect(textOf(two)).toEqual([C.secondStrike]);
  });
  it('hand it over with no prospect when the name or the city is still missing', () => {
    const one = salesStep(at('NAME'), say('@@'), IN_HOURS);
    const two = salesStep(one.next, say('@@'), IN_HOURS);
    expect(two.action).toEqual({ type: 'HANDOFF' });
    expect(two.next.step).toBe('HANDOFF');
    const city = salesStep(salesStep(at('CITY', { answers: { ...EMPTY, name: 'Budi' } }), say('1'), IN_HOURS).next, say('2'), IN_HOURS);
    expect(city.action).toEqual({ type: 'HANDOFF' });
  });
  it('count in a row only: a right answer clears the count', () => {
    const one = salesStep(at('CAPITAL', { answers: named }), say('mungkin'), IN_HOURS);
    const ok = salesStep(one.next, say('2'), IN_HOURS);
    expect(ok.next).toMatchObject({ step: 'LOCATION', strikes: 0 });
    expect(salesStep(ok.next, say('hah'), IN_HOURS).action).toEqual({ type: 'NONE' });
  });
});

describe('MENU and the end', () => {
  it('MENU starts over from any step and forgets the consent and the answers', () => {
    const r = salesStep(at('CAPITAL', { answers: { ...EMPTY, name: 'Budi', city: 'Bekasi' } }), say(' menu '), IN_HOURS);
    expect(r.replies).toEqual([prompt('GREET')]);
    expect(r.next).toMatchObject({ step: 'GREET', consentAt: null, answers: EMPTY });
  });
  it('says nothing once the flow is over', () => {
    for (const step of ['DONE', 'HANDOFF'] as const) {
      const r = salesStep(at(step), say('halo?'), IN_HOURS);
      expect(r).toMatchObject({ replies: [], action: { type: 'NONE' } });
    }
  });
});
