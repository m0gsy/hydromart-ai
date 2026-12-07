import { describe, expect, it, vi } from 'vitest';
import { AlarmThrottle, bearerMatches, failureAlarm, readFailure, throttledAlarm } from './n8n-failure';

const TOKEN = 't'.repeat(40);

describe('bearerMatches', () => {
  it('takes exactly the token, after Bearer in any case', () => {
    expect(bearerMatches(`Bearer ${TOKEN}`, TOKEN)).toBe(true);
    expect(bearerMatches(`bearer ${TOKEN}`, TOKEN)).toBe(true);
  });

  it('refuses anything else', () => {
    for (const header of [null, '', TOKEN, `Basic ${TOKEN}`, `Bearer ${TOKEN}x`, `Bearer ${TOKEN.slice(1)}`, 'Bearer ']) {
      expect(bearerMatches(header, TOKEN)).toBe(false);
    }
  });
});

describe('readFailure', () => {
  it('reads the report n8n sends, cleaned and bounded', () => {
    expect(
      readFailure({ workflow: 'hd franchise', executionId: '231', node: 'Notify\nHQ', message: 'm'.repeat(400) }),
    ).toEqual({ workflow: 'hd franchise', executionId: '231', node: 'Notify HQ', message: 'm'.repeat(300) });
  });

  it('needs a workflow name, and makes do without the rest', () => {
    expect(readFailure({ workflow: 'w' })).toEqual({ workflow: 'w', executionId: null, node: null, message: null });
    for (const body of [null, [], 'x', {}, { workflow: '  ' }, { workflow: 3 }]) expect(readFailure(body)).toBeNull();
  });
});

describe('failureAlarm', () => {
  it('says which workflow, where and why', () => {
    expect(failureAlarm({ workflow: 'w', executionId: '9', node: 'n', message: 'boom' }, 0)).toBe(
      'n8n workflow "w" failed at node "n" (execution 9): boom',
    );
    expect(failureAlarm({ workflow: 'w', executionId: null, node: null, message: null }, 2)).toBe(
      'n8n workflow "w" failed: no message (2 more failure(s) of it since the last alarm)',
    );
  });
});

describe('AlarmThrottle', () => {
  it('lets one alarm per workflow through per window and counts the rest into the next', () => {
    let now = 0;
    const throttle = new AlarmThrottle(1000, () => now);
    expect(throttle.admit('a')).toBe(0);
    expect(throttle.admit('a')).toBeNull();
    expect(throttle.admit('b')).toBe(0);
    now = 999;
    expect(throttle.admit('a')).toBeNull();
    now = 1000;
    expect(throttle.admit('a')).toBe(2);
    expect(throttle.admit('a')).toBeNull();
  });

  it('lets the next report try again when an alarm could not go out', () => {
    const throttle = new AlarmThrottle(1000, () => 5);
    expect(throttle.admit('a')).toBe(0);
    throttle.undo('a', 0);
    expect(throttle.admit('a')).toBe(1);
  });

  it('counts the reports held back while the failed alarm was being sent, and those it carried', () => {
    const throttle = new AlarmThrottle(1000, () => 5);
    expect(throttle.admit('a')).toBe(0);
    expect(throttle.admit('a')).toBeNull();
    expect(throttle.admit('a')).toBeNull();
    throttle.undo('a', 0);
    expect(throttle.admit('a')).toBe(3);
    throttle.undo('a', 3);
    expect(throttle.admit('a')).toBe(4);
  });
});

describe('throttledAlarm', () => {
  it('sends one of a kind a window, with the count of those held back, and never throws', async () => {
    let now = 0;
    const throttle = new AlarmThrottle(1000, () => now);
    const send = vi.fn<(text: string) => Promise<boolean>>(async () => true);
    await throttledAlarm(throttle, 'k', 'down', send);
    await throttledAlarm(throttle, 'k', 'down', send);
    await throttledAlarm(throttle, 'k', 'down', send);
    expect(send.mock.calls.map((c) => c[0])).toEqual(['down']);
    now = 1000;
    await throttledAlarm(throttle, 'k', 'down', send);
    expect(send.mock.calls.at(-1)![0]).toBe('down (2 more time(s) since the last alarm)');
  });

  it('tries again at the next call when the send says no or throws, counting the one that did not go out', async () => {
    const throttle = new AlarmThrottle(1000, () => 5);
    const send = vi.fn<(text: string) => Promise<boolean>>(async () => false);
    await throttledAlarm(throttle, 'k', 'down', send);
    send.mockRejectedValueOnce(new Error('webhook'));
    await expect(throttledAlarm(throttle, 'k', 'down', send)).resolves.toBeUndefined();
    send.mockResolvedValueOnce(true);
    await throttledAlarm(throttle, 'k', 'down', send);
    expect(send.mock.calls.map((c) => c[0])).toEqual(['down', 'down (1 more time(s) since the last alarm)', 'down (2 more time(s) since the last alarm)']);
    await throttledAlarm(throttle, 'k', 'down', send);
    expect(send).toHaveBeenCalledTimes(3);
  });
});
