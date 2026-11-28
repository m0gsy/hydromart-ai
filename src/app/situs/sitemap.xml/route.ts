import { sitemapResponse } from '@/site/respond';

export const dynamic = 'force-dynamic';

export const GET = (req: Request) => sitemapResponse(req);
