import { pageResponse } from '@/site/respond';

// Rendered per request: the mode and the live version are read at run time, never at build time.
export const dynamic = 'force-dynamic';

/** depothydromart.id/ (the production host rewrites it to /situs). */
export const GET = (req: Request) => pageResponse(req, 'beranda');
