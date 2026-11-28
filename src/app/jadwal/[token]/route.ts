import { after } from 'next/server';

import { prisma } from '@/lib/db';
import { bookingPage } from '@/lib/wa/sales/booking-page';

export const dynamic = 'force-dynamic';

// SA-6: the public booking page of a calon mitra (src/lib/wa/sales/booking-page.ts). Not behind a session; the link is the credential.
const later = (work: () => Promise<unknown>) => after(work);

export async function GET(req: Request, ctx: { params: Promise<{ token: string }> }) {
  return bookingPage(req, (await ctx.params).token, { db: prisma, later });
}
export async function POST(req: Request, ctx: { params: Promise<{ token: string }> }) {
  return bookingPage(req, (await ctx.params).token, { db: prisma, later });
}
