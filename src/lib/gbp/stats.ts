/**
 * AI-20c: the numbers of /reputasi, by SQL on read (nothing is stored): per active location the average rating
 * over 30 and 90 days, the count by star, how many reviews wait for an answer and the age of the oldest, and the
 * median time from review to our first reply. A review counts as answered when it was answered on Google or a
 * reply of ours has reached Google.
 */
import type { PrismaClient } from '@/generated/prisma/client';

export type LocationStats = {
  id: string;
  title: string;
  avg30: number | null;
  avg90: number | null;
  stars: [number, number, number, number, number];
  unanswered: number;
  oldestUnansweredAt: Date | null;
  medianReplySeconds: number | null;
};

type Row = {
  id: string;
  title: string;
  avg30: number | null;
  avg90: number | null;
  s1: number;
  s2: number;
  s3: number;
  s4: number;
  s5: number;
  unanswered: number;
  oldest: Date | null;
  median: number | null;
};

export async function locationStats(db: Pick<PrismaClient, '$queryRaw'>, now: Date): Promise<LocationStats[]> {
  const rows = await db.$queryRaw<Row[]>`
    SELECT l.id::text AS id, l.title,
      (AVG(r.rating) FILTER (WHERE r.created_on >= ${now}::timestamptz - interval '30 days'))::float8 AS avg30,
      (AVG(r.rating) FILTER (WHERE r.created_on >= ${now}::timestamptz - interval '90 days'))::float8 AS avg90,
      (COUNT(r.id) FILTER (WHERE r.rating = 1))::int AS s1, (COUNT(r.id) FILTER (WHERE r.rating = 2))::int AS s2,
      (COUNT(r.id) FILTER (WHERE r.rating = 3))::int AS s3, (COUNT(r.id) FILTER (WHERE r.rating = 4))::int AS s4,
      (COUNT(r.id) FILTER (WHERE r.rating = 5))::int AS s5,
      (COUNT(r.id) FILTER (WHERE NOT r.replied_externally AND p.first_posted_at IS NULL))::int AS unanswered,
      MIN(r.created_on) FILTER (WHERE NOT r.replied_externally AND p.first_posted_at IS NULL) AS oldest,
      (percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (p.first_posted_at - r.created_on))) FILTER (WHERE p.first_posted_at IS NOT NULL))::float8 AS median
    FROM gbp_locations l
    LEFT JOIN gbp_reviews r ON r.location_id = l.id
    LEFT JOIN gbp_replies p ON p.review_id = r.id
    WHERE l.active
    GROUP BY l.id, l.title
    ORDER BY l.title`;
  return rows.map((r) => ({ id: r.id, title: r.title, avg30: r.avg30, avg90: r.avg90, stars: [r.s1, r.s2, r.s3, r.s4, r.s5], unanswered: r.unanswered, oldestUnansweredAt: r.oldest, medianReplySeconds: r.median }));
}
