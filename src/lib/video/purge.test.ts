import { describe, expect, it } from 'vitest';

import { due, type PostAge } from './purge';

// AI-18f: the retention rules on fixed clocks (plan section 2.3; REJECTED by last activity, owner 8 Dec). The run is at
// 02:30 WIB = 19:30 UTC the day before, so a rule on a WIB day turns at 17:00 UTC. The database half (rows, files, the
// sweep, the quota alarm) is test/db/ai18f-purge.db.test.ts.
const DAY = 86_400_000;
const NOW = new Date('2026-12-07T19:30:00Z'); // 8 Dec 02:30 WIB
const ago = (days: number, ms = 0) => new Date(NOW.getTime() - days * DAY + ms);
const post = (p: Partial<PostAge>): PostAge => ({ status: 'DRAFT', createdAt: ago(400), decidedAt: null, tayangOn: null, lastFile: null, ...p });
const none = { files: false, renders: false };
const all = { files: true, renders: true };

describe('which files of a post the retention rules let go', () => {
  it('a draft: 60 days after its last activity, the post or its newest file, to the millisecond', () => {
    expect(due(post({ createdAt: ago(60) }), NOW)).toEqual(all);
    expect(due(post({ createdAt: ago(60, 1) }), NOW)).toEqual(none);
    expect(due(post({ createdAt: ago(200), lastFile: ago(59) }), NOW)).toEqual(none);
    expect(due(post({ createdAt: ago(200), lastFile: ago(60) }), NOW)).toEqual(all);
    // A file older than the post (a copied version) never makes it younger than it is.
    expect(due(post({ createdAt: ago(61), lastFile: ago(90) }), NOW)).toEqual(all);
  });

  it('a REJECTED post: 14 days after the later of the decision and its newest file, since it is still edited and rendered', () => {
    expect(due(post({ status: 'REJECTED', decidedAt: ago(14) }), NOW)).toEqual(all);
    expect(due(post({ status: 'REJECTED', decidedAt: ago(14, 1) }), NOW)).toEqual(none);
    expect(due(post({ status: 'REJECTED', decidedAt: ago(30), lastFile: ago(3) }), NOW)).toEqual(none);
    expect(due(post({ status: 'REJECTED', decidedAt: ago(30), lastFile: ago(14) }), NOW)).toEqual(all);
    expect(due(post({ status: 'REJECTED', decidedAt: ago(3), lastFile: ago(30) }), NOW)).toEqual(none);
    // A decision without its date falls back to the post's own.
    expect(due(post({ status: 'REJECTED', createdAt: ago(14) }), NOW)).toEqual(all);
  });

  it('a REVISI post: 14 days after the decision, whatever its files (it is closed; the next version is another post)', () => {
    expect(due(post({ status: 'REVISI', decidedAt: ago(14), lastFile: ago(1) }), NOW)).toEqual(all);
    expect(due(post({ status: 'REVISI', decidedAt: ago(14, 1) }), NOW)).toEqual(none);
  });

  it('an APPROVED post never published: 90 days after the decision', () => {
    expect(due(post({ status: 'APPROVED', decidedAt: ago(90) }), NOW)).toEqual(all);
    expect(due(post({ status: 'APPROVED', decidedAt: ago(90, 1), lastFile: ago(200) }), NOW)).toEqual(none);
  });

  it('a published post: clips and narration from the WIB day 30 days after tayang_on, MP4s from the day 90 days after', () => {
    const tayang = (tayangOn: string, at: Date) => due(post({ status: 'TAYANG', decidedAt: ago(500), tayangOn }), at);
    // 2026-11-08 + 30 = 2026-12-08, which begins at 2026-12-07T17:00Z.
    expect(tayang('2026-11-08', new Date('2026-12-07T16:59:59.999Z'))).toEqual(none);
    expect(tayang('2026-11-08', new Date('2026-12-07T17:00:00Z'))).toEqual({ files: true, renders: false });
    expect(tayang('2026-11-08', NOW)).toEqual({ files: true, renders: false });
    // 2026-09-09 + 90 = 2026-12-08.
    expect(tayang('2026-09-09', new Date('2026-12-07T16:59:59.999Z'))).toEqual({ files: true, renders: false });
    expect(tayang('2026-09-09', new Date('2026-12-07T17:00:00Z'))).toEqual(all);
    expect(due(post({ status: 'TAYANG', tayangOn: null }), NOW)).toEqual(none);
  });

  it('a post waiting for approval keeps everything, and so does a state it does not know', () => {
    expect(due(post({ status: 'PENDING', createdAt: ago(900), decidedAt: ago(900) }), NOW)).toEqual(none);
    expect(due(post({ status: 'ARCHIVED', createdAt: ago(900) }), NOW)).toEqual(none);
  });
});
