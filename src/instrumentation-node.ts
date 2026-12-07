import { prisma } from '@/lib/db';
import { startSweeps } from '@/lib/sweeps';
import { siteMode } from '@/site/mode';

// AI-5: imported once by src/instrumentation.ts in the Node.js server. Never during a build, and never in the public
// site's process (SITE_MODE=live is only the `site` service): it connects as ai_site, which reads two views and counts
// hits, so every sweep there failed on a privilege and its alarms were noise (go-live, 7 Dec 2026).
if (process.env.NEXT_PHASE !== 'phase-production-build' && siteMode() !== 'live') startSweeps(prisma);
