import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { WarningIcon } from './icons';

describe('icons', () => {
  it('keep a 16px floor when the className carries no size, and let a size class win', () => {
    // A className without a size replaced the default size-4, and the svg grew to the width of its box.
    expect(renderToStaticMarkup(<WarningIcon className="mt-0.5 shrink-0" />)).toMatch(/<svg[^>]* width="16" height="16"/);
    expect(renderToStaticMarkup(<WarningIcon className="size-6" />)).toContain('class="shrink-0 size-6"');
    expect(renderToStaticMarkup(<WarningIcon />)).toContain('class="shrink-0 size-4"');
  });
});
