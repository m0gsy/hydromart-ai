import { prisma } from '@/lib/db';
import { startSweeps } from '@/lib/sweeps';

// AI-5: imported once by src/instrumentation.ts in the Node.js server. Never during a build.
if (process.env.NEXT_PHASE !== 'phase-production-build') startSweeps(prisma);
