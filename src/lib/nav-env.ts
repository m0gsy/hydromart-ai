// The env-driven part of NavFlags, read on the server (the shell is a client component and must not import these).
import { attributionOn } from '@/lib/attribution/rules';
import { docsConfig } from '@/lib/docs/config';
import { bookingOn } from '@/lib/wa/sales/booking';

import type { NavFlags } from './nav';

export type NavEnv = Omit<NavFlags, 'crm'>;

/** WA2_ENABLED true or 1: the same test as the CS inbox's own gate. */
export const navEnv = (): NavEnv => ({
  wa2: ['true', '1'].includes((process.env.WA2_ENABLED ?? '').trim().toLowerCase()),
  attribution: attributionOn(),
  booking: bookingOn(),
  upsell: docsConfig().upsell,
});
