import { describe, expect, it } from 'vitest';

import { depotHdHref } from './hd-link';

const ID = '00000000-0000-4000-8000-0000000000d1';
const O = 'https://web.test';
describe('depotHdHref', () => {
  it('opens the depot page for the HQ depot directory roles, the list when no depot is given', () => {
    for (const role of ['HEAD_OFFICE', 'DIREKTUR', 'SUPER_ADMIN']) {
      expect(depotHdHref(O, ID, role)).toBe(`${O}/hq/depots/detail?id=${ID}`);
      expect(depotHdHref(O, undefined, role)).toBe(`${O}/hq/depots`);
    }
  });
  it('sends the depot-directory roles outside HQ to /dashboard/depots', () => {
    for (const role of ['KEPALA_DEPOT', 'MANAGER', 'FRANCHISE_OWNER']) expect(depotHdHref(O, ID, role)).toBe(`${O}/dashboard/depots`);
  });
  it('gives every other role no link at all', () => {
    for (const role of ['FINANCE', 'MARKETING', 'SUPERVISOR', 'HR', 'custom-role']) expect(depotHdHref(O, ID, role)).toBeNull();
  });
});
