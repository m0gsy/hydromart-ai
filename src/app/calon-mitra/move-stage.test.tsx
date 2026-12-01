// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { STAGE } from '@/lib/crm/labels';
import { moveOptions } from '@/lib/crm/board';

import { MoveStage } from './move-stage';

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

describe('Pindah ke…', () => {
  it('posts a move that needs nothing after a cancelled dialog that asked for a lost reason', async () => {
    const action = vi.fn(async () => undefined);
    const host = document.createElement('div');
    document.body.replaceChildren(host);
    const root = createRoot(host);
    await act(async () => root.render(<MoveStage id="p1" name="Ibu Sri" current="NEW" options={moveOptions('NEW', null, '2026-11-18')} labels={STAGE} action={action} next="/calon-mitra?stage=NEW" />));
    const select = host.querySelector('select')!;
    // The current stage is the first option and the default.
    expect(select.value).toBe('NEW');
    expect(select.options[0]?.textContent).toBe('Lead Baru');
    const pick = async (to: string) =>
      act(async () => {
        select.value = to;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      });
    await pick('LOST');
    expect(host.querySelector('textarea[name="lostReason"]')).not.toBeNull();
    expect(action).not.toHaveBeenCalled();
    await act(async () => {
      [...host.querySelectorAll('button')].find((b) => b.textContent === 'Batal')!.click();
    });
    expect(host.querySelector('textarea')).toBeNull();
    expect(select.value).toBe('NEW');
    await pick('NEW');
    expect(action).not.toHaveBeenCalled();
    await pick('CONTACTED');
    expect(action).toHaveBeenCalledTimes(1);
    const form = (action.mock.calls[0] as unknown as [FormData])[0];
    expect(form.get('to')).toBe('CONTACTED');
    expect(form.get('id')).toBe('p1');
    expect(form.get('next')).toBe('/calon-mitra?stage=NEW');
    expect(form.get('lostReason')).toBeNull();
    await act(async () => root.unmount());
  });
});
