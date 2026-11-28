// SA-3: the chat panel on the prospect page: the last messages of the calon mitra's chat on number 3 and a link to the
// whole thread. Nothing is read (and nothing is audited) while number 3 is off, not ready, or not this person's entity.
import { Chip } from '@/components/data-state';
import { Link } from '@/components/ui';
import type { CrmAccess } from '@/lib/crm/access';
import { prisma } from '@/lib/db';
import { dayMonth, wibClock, wibDate } from '@/lib/read/format';
import { waConfig } from '@/lib/wa/config';
import { openThread } from '@/lib/wa/cs';
import { chatOfProspect } from '@/lib/wa/sales/inbox';
import { windowLeft } from '@/lib/wa/window';

import { SalesStateChip } from './ui';

const LAST = 5;
const at = (d: Date) => `${dayMonth(wibDate(d))}, ${wibClock(d)}`;

/** A function the page awaits (not an async component), so the page tests can render it. */
export async function waChatPanel({ access, prospectId, me }: { access: CrmAccess; prospectId: string; me: string }): Promise<React.ReactNode> {
  const cfg = waConfig(process.env, 'SALES');
  if (!cfg.ready || access.kind !== 'full' || !access.legalEntities.some((e) => e.id === cfg.legalEntityId)) return null;
  const deps = { db: prisma, cfg };
  const chatId = await chatOfProspect(deps, prospectId);
  const thread = chatId ? await openThread(deps, { id: me, name: 'Sales', reply: true, manage: access.settings }, chatId) : null;
  if (!chatId || !thread) return null;
  const left = windowLeft(thread.windowUntil, new Date());
  return (
    <section aria-label="Chat WhatsApp nomor 3">
      <h2 className="type-h2 mt-8 border-t border-ink pt-4">Chat WhatsApp nomor 3</h2>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <SalesStateChip state={thread.state} />
        <Chip kind={left ? 'complete' : 'hold'}>{left ? `Jendela terbuka, sisa ${left}` : 'Jendela 24 jam tutup'}</Chip>
        {thread.assignedName ? <span className="text-text-2">Dipegang {thread.assignedName}</span> : null}
        <Link variant="action" arrow href={`/calon-mitra/wa/${chatId}`}>
          Buka percakapan dan balas
        </Link>
      </div>
      <ol className="mt-3 flex max-w-2xl flex-col gap-2">
        {thread.messages.slice(-LAST).map((m) => (
          <li key={m.id} className="rounded-hm border border-rule p-3">
            <p className="type-caption text-label">
              {m.direction === 'IN' ? 'Calon mitra' : m.sender === 'BOT' ? 'Bot' : 'Sales'} · {at(m.createdAt)}
            </p>
            <p className="mt-1 whitespace-pre-wrap break-words">{m.kind === 'TEXT' ? (m.body ?? '(isi sudah dihapus)') : '(bukan teks)'}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}
