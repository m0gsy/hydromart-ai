// AK-4e: the three result sections of /cari, each its own async block (its own Suspense in page.tsx) and its own
// state. `q` is shown as plain text (React escapes it) and is never logged, not even when a read fails.
import { Card, CardState } from '@/app/ringkasan/views';
import { Note } from '@/components/data-state';
import { WarningIcon } from '@/components/icons';
import { Link } from '@/components/ui';
import { prisma } from '@/lib/db';
import { maskPhone } from '@/lib/crm/board';
import { STAGE } from '@/lib/crm/labels';
import type { LegalEntity } from '@/lib/crm/access';
import { readScope } from '@/lib/ringkasan/reads';
import { searchAgents, searchDepots, searchProspects, type Found } from '@/lib/search/cari';
import { yesterdayOf, type Run } from '@/lib/read/load';

const none = (q: string) => <p>{`Tidak ada yang cocok dengan "${q}".`}</p>;
const more = (yes: boolean) => (yes ? <p className="type-caption mt-3 text-text-2">Lebih dari 10 hasil, persempit pencarian</p> : null);
const ROW = 'flex min-h-12 flex-col justify-center border-b border-rule py-2 last:border-b-0';

const broke = (title: string) => (
  <Card title={title}>
    <Note title="Tidak bisa dibaca sekarang." icon={<WarningIcon />} look="border-attention-fill bg-attention-bg">
      Muat ulang sebentar lagi.
    </Note>
  </Card>
);

function List<T extends { id: string }>({ found, q, row }: { found: Found<T>; q: string; row: (r: T) => React.ReactNode }) {
  return found.rows.length === 0 ? (
    none(q)
  ) : (
    <>
      <ul>
        {found.rows.map((r) => (
          <li key={r.id} className={ROW}>
            {row(r)}
          </li>
        ))}
      </ul>
      {more(found.more)}
    </>
  );
}

export async function DepotSection({ run, q }: { run: Run; q: string }) {
  let read: Awaited<ReturnType<typeof readScope>>;
  try {
    read = await readScope(run, yesterdayOf(run.now));
  } catch {
    return broke('Depot');
  }
  const { view } = read;
  if (view.data === null) return <CardState title="Depot" status={view.status} />;
  const found = searchDepots(view.data.depots ?? [], q);
  return (
    <Card title="Depot">
      <List
        found={found}
        q={q}
        row={(d) => (
          <Link href={`/depot/${d.id}`} className="break-words">
            {[d.code, d.label].filter(Boolean).join(' · ')}
          </Link>
        )}
      />
    </Card>
  );
}

export async function AgentSection({ q }: { q: string }) {
  let found: Found<{ id: string; name: string; description: string }>;
  try {
    found = await searchAgents(prisma, q);
  } catch {
    return broke('Agen');
  }
  return (
    <Card title="Agen">
      <List
        found={found}
        q={q}
        row={(a) => (
          <>
            <Link href={`/tim-ai/${a.id}`} className="break-words">
              {a.name}
            </Link>
            <span className="type-caption line-clamp-2 break-words text-text-2">{a.description}</span>
          </>
        )}
      />
    </Card>
  );
}

export async function ProspectSection({ q, entities }: { q: string; entities: LegalEntity[] }) {
  let found: Awaited<ReturnType<typeof searchProspects>>;
  try {
    found = await searchProspects(prisma, entities.map((e) => e.id), q);
  } catch {
    return broke('Calon mitra');
  }
  return (
    <Card title="Calon mitra">
      <List
        found={found}
        q={q}
        row={(p) => (
          <>
            <Link href={`/calon-mitra/${p.id}`} className="break-words">
              {p.fullName}
            </Link>
            <span className="type-caption break-words text-text-2">{[p.city, STAGE[p.stage], maskPhone(p.phone)].filter(Boolean).join(' · ')}</span>
          </>
        )}
      />
    </Card>
  );
}

/** Shown in a section's place when its access could not be read: that is not the same as having no access. */
export const Unreadable = ({ title, text }: { title: string; text: string }) => (
  <Card title={title}>
    <Note title={text} icon={<WarningIcon />} look="border-attention-fill bg-attention-bg" />
  </Card>
);
