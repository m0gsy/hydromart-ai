// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { AgentSwitch } from './agent-switch';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // jsdom has no modal dialog.
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
});

async function mount(props: Partial<React.ComponentProps<typeof AgentSwitch>>) {
  const start = vi.fn(async () => undefined as void);
  const stop = vi.fn(async () => undefined as void);
  const host = document.createElement('div');
  document.body.replaceChildren(host);
  const root = createRoot(host);
  await act(async () => root.render(<AgentSwitch id="iklan" name="Iklan" on canChange startAction={start} stopAction={stop} {...props} />));
  return { host, start, stop, root };
}

const flip = (host: HTMLElement) => act(async () => host.querySelector<HTMLInputElement>('input[role="switch"]')!.click());
const press = (host: HTMLElement, text: string) => act(async () => [...host.querySelectorAll('button')].find((b) => b.textContent === text)!.click());

describe('the switch of an agent', () => {
  it('opens a dialog that asks the reason, and posts the stop action with the agent and the reason', async () => {
    const { host, start, stop, root } = await mount({});
    expect(host.querySelector('dialog')?.hasAttribute('open')).toBe(false);
    await flip(host);
    expect(host.querySelector('dialog')?.hasAttribute('open')).toBe(true);
    expect(host.querySelector('dialog h3')?.textContent).toBe('Hentikan agen Iklan?');
    const reason = host.querySelector<HTMLTextAreaElement>('textarea[name="alasan"]')!;
    expect(reason.required).toBe(true);
    expect(stop).not.toHaveBeenCalled();
    reason.value = 'biaya hampir habis';
    await press(host, 'Hentikan agen');
    expect(stop).toHaveBeenCalledTimes(1);
    expect(start).not.toHaveBeenCalled();
    const form = (stop.mock.calls[0] as unknown as [FormData])[0];
    expect(form.get('agent')).toBe('iklan');
    expect(form.get('alasan')).toBe('biaya hampir habis');
    await act(async () => root.unmount());
  });

  it('posts the start action for an agent that is off', async () => {
    const { host, start, stop, root } = await mount({ on: false });
    expect(host.textContent).toContain('Dijeda');
    await flip(host);
    expect(host.querySelector('dialog h3')?.textContent).toBe('Nyalakan agen Iklan?');
    host.querySelector<HTMLTextAreaElement>('textarea[name="alasan"]')!.value = 'sudah dicek';
    await press(host, 'Nyalakan agen');
    expect(start).toHaveBeenCalledTimes(1);
    expect(stop).not.toHaveBeenCalled();
    expect((start.mock.calls[0] as unknown as [FormData])[0].get('alasan')).toBe('sudah dicek');
    await act(async () => root.unmount());
  });

  it('can be cancelled without posting', async () => {
    const { host, start, stop, root } = await mount({});
    await flip(host);
    await press(host, 'Batal');
    expect(host.querySelector('dialog')?.hasAttribute('open')).toBe(false);
    expect(start).not.toHaveBeenCalled();
    expect(stop).not.toHaveBeenCalled();
    await act(async () => root.unmount());
  });

  it('is disabled for a reader who may not switch the agent on, and says who locked it', async () => {
    const { host, root } = await mount({ on: false, canChange: false, locked: 'Pemasaran' });
    expect(host.querySelector<HTMLInputElement>('input[role="switch"]')!.disabled).toBe(true);
    expect(host.textContent).toContain('Dikunci Pemasaran');
    await act(async () => root.unmount());
  });

  it('is disabled without a lock caption for a reader who may only look', async () => {
    const { host, root } = await mount({ canChange: false });
    expect(host.querySelector<HTMLInputElement>('input[role="switch"]')!.disabled).toBe(true);
    expect(host.textContent).not.toContain('Dikunci');
    await act(async () => root.unmount());
  });
});
