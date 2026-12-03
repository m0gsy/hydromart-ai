// The depots (id and name) the signed-in person may read, from the read API's scope answer. Unreadable is an empty list:
// a note for a depot is then refused (fail closed), and only network-wide notes are shown.
import type { Session } from '@/lib/auth/session';
import { readerFor, Run, yesterdayOf } from '@/lib/read/load';

export async function myDepots(session: Pick<Session, 'token' | 'sub' | 'role' | 'depotId' | 'exp'>): Promise<Record<string, string>> {
  try {
    const { reader } = readerFor(session as Session);
    const run = new Run(reader, Date.now(), session.role, '/ringkasan/catatan');
    return Object.fromEntries((await run.scope(yesterdayOf(run.now))).depots.map((d) => [d.depotId, d.name]));
  } catch {
    return {};
  }
}
