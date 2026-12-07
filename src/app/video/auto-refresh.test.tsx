// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// AI-18d: the page fetches its server data again every `seconds` while a video is being made, never from a tab in the
// background, and stops when the card no longer renders it.
const refresh = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

import { AutoRefresh } from './auto-refresh';

let hidden = false;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
});
beforeEach(() => {
  vi.useFakeTimers();
  refresh.mockClear();
  hidden = false;
});
afterEach(() => vi.useRealTimers());

describe('AutoRefresh', () => {
  it('refreshes every `seconds` while in view, skips a tab in the background, and stops once unmounted', async () => {
    const root = createRoot(document.createElement('div'));
    await act(async () => root.render(<AutoRefresh seconds={15} />));
    vi.advanceTimersByTime(14_999);
    expect(refresh).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(refresh).toHaveBeenCalledTimes(1);
    hidden = true;
    vi.advanceTimersByTime(45_000);
    expect(refresh).toHaveBeenCalledTimes(1);
    hidden = false;
    vi.advanceTimersByTime(15_000);
    expect(refresh).toHaveBeenCalledTimes(2);
    await act(async () => root.unmount());
    vi.advanceTimersByTime(60_000);
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('asks at once when the tab comes back, nothing when it goes to the background, and nothing once unmounted', async () => {
    const root = createRoot(document.createElement('div'));
    await act(async () => root.render(<AutoRefresh seconds={15} />));
    hidden = true;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(refresh).not.toHaveBeenCalled();
    hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(refresh).toHaveBeenCalledTimes(1);
    await act(async () => root.unmount());
    document.dispatchEvent(new Event('visibilitychange'));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('takes a new period when rendered again with one, keeping a single timer', async () => {
    const root = createRoot(document.createElement('div'));
    await act(async () => root.render(<AutoRefresh seconds={15} />));
    await act(async () => root.render(<AutoRefresh seconds={5} />));
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(5_000);
    expect(refresh).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(10_000);
    expect(refresh).toHaveBeenCalledTimes(3);
    await act(async () => root.unmount());
    expect(vi.getTimerCount()).toBe(0);
  });
});
