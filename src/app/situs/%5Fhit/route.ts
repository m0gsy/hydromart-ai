import { hitResponse } from '@/site/hit';

export const dynamic = 'force-dynamic';

/** POST /situs/_hit (the folder name escapes the underscore, which Next would otherwise read as a private folder). */
export const POST = (req: Request) => hitResponse(req);
