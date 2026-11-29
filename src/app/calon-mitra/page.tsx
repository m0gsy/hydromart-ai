import type { Metadata } from 'next';

import { ArahScope } from '@/components/arah';
import { DenseTable } from '@/components/cards';
import { EmptyNote } from '@/components/data-state';
import { Link } from '@/components/ui';
import { arahOf } from '@/lib/arah';
import { prisma } from '@/lib/db';
import { advise } from '@/lib/crm/advice';
import { LABEL, SOURCE, STAGE, STAGES } from '@/lib/crm/labels';
import { picCandidates, picName } from '@/lib/crm/pics';
import { isQueue } from '@/lib/leads/queue';
import { listProspects, pageOf, summary, type ListFilter } from '@/lib/crm/queries';
import { dayLabel, wibClock, wibDate } from '@/lib/read/format';

import { SummaryView } from './summary-view';
import { takeFromQueueAction } from './actions';
import { Act, blocked, CrmFrame, one, openCrm, Pick, Result, SubNav, Submit } from './ui';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Calon mitra' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const has = (table: object, v: string | undefined) => (v !== undefined && Object.hasOwn(table, v) ? v : undefined);

/**
 * AI-13b: the pipeline, with stage counts, filters and a search by name, city or phone. A person
 * with aggregate access only sees the summary here (no name, no phone).
 */
export default async function CalonMitraPage(props: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const arah = arahOf(((await props.searchParams) ?? {}).arah);
  return (
    <ArahScope arah={arah}>
      {await board(props)}
    </ArahScope>
  );
}

async function board({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const q = (await searchParams) ?? {};
  const { session, access } = await openCrm('/calon-mitra');
  const stop = blocked(access, true);
  if (stop || (access.kind !== 'full' && access.kind !== 'aggregate')) {
    return (
      <CrmFrame access={access}>
        <div className="mt-4">{stop}</div>
      </CrmFrame>
    );
  }
  const ids = access.legalEntities.map((e) => e.id);
  if (access.kind === 'aggregate') {
    return (
      <CrmFrame access={access}>
        <SubNav access={access} current="ringkasan" />
        <SummaryView s={await summary(prisma, ids, new Date())} me={session.sub} people={await picCandidates(session.token)} />
      </CrmFrame>
    );
  }

  const filter: ListFilter = {
    stage: has(STAGE, one(q.stage)) as ListFilter['stage'],
    source: has(SOURCE, one(q.source)) as ListFilter['source'],
    label: has(LABEL, one(q.label)) as ListFilter['label'],
    pic: UUID.test(one(q.pic) ?? '') ? one(q.pic) : undefined,
    q: one(q.q)?.slice(0, 80),
    antrean: one(q.antrean) === '1' || undefined,
  };
  const [list, people] = await Promise.all([listProspects(prisma, ids, filter, pageOf(one(q.page))), picCandidates(session.token)]);
  const { rows, stageCounts, pics } = list;
  const total = Object.values(stageCounts).reduce((a, b) => a + b, 0);
  /** A link to another page of the same filtered list. */
  const pageHref = (n: number) => {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries({ stage: filter.stage, source: filter.source, label: filter.label, pic: filter.pic, q: filter.q, antrean: filter.antrean ? '1' : undefined })) if (v) params.set(k, v);
    params.set('page', String(n));
    return '/calon-mitra?' + params;
  };
  return (
    <CrmFrame access={access}>
      <SubNav access={access} current="daftar" />
      <Result e={one(q.e)} ok={one(q.ok)} />
      <h1 className="type-display mt-4">{total} calon mitra.</h1>
      <ul className="type-caption mt-2 flex flex-wrap gap-x-4 gap-y-1 text-text-2">
        {STAGES.map((st) => (
          <li key={st}>
            <Link href={`/calon-mitra?stage=${st}`}>
              {STAGE[st]}: {stageCounts[st] ?? 0}
            </Link>
          </li>
        ))}
        {list.queueCount > 0 || filter.antrean ? (
          <li>
            <Link href="/calon-mitra?antrean=1">Antrean formulir: {list.queueCount ?? 0}</Link>
          </li>
        ) : null}
      </ul>

      <form method="get" action="/calon-mitra" role="search" aria-label="Cari dan saring calon mitra" className="mt-5 grid grid-cols-1 gap-3 @min-[40rem]:grid-cols-3">
        <label className="flex flex-col gap-1 @min-[40rem]:col-span-3">
          <span className="type-label text-ink">Cari nama, kota, atau nomor WhatsApp</span>
          <input name="q" type="search" defaultValue={filter.q} maxLength={80} className="min-h-11 w-full rounded-hm border border-ink bg-surface px-3 text-ink" />
        </label>
        <Pick label="Tahap" name="stage" options={STAGE} defaultValue={filter.stage ?? ''} empty="Semua tahap" />
        <Pick label="Sumber" name="source" options={SOURCE} defaultValue={filter.source ?? ''} empty="Semua sumber" />
        <Pick label="Label" name="label" options={LABEL} defaultValue={filter.label ?? ''} empty="Semua label" />
        <Pick
          label="PIC"
          name="pic"
          options={Object.fromEntries(pics.map((p) => [p, picName(people, p, session.sub)]))}
          defaultValue={filter.pic ?? ''}
          empty="Semua PIC"
        />
        <div className="flex items-end gap-3">
          <Submit>Terapkan</Submit>
          <Link variant="action" href="/calon-mitra">
            Hapus saringan
          </Link>
        </div>
      </form>

      <div className="mt-6">
        {rows.length === 0 ? (
          <EmptyNote title={total === 0 ? 'Belum ada calon mitra' : 'Tidak ada calon mitra yang cocok dengan saringan ini'} />
        ) : (
          <DenseTable
            columns={[
              { key: 'name', label: 'Nama' },
              { key: 'city', label: 'Kota' },
              { key: 'phone', label: 'WhatsApp' },
              { key: 'stage', label: 'Tahap' },
              { key: 'source', label: 'Sumber' },
              { key: 'pic', label: 'PIC' },
              { key: 'label', label: 'Label' },
              { key: 'next', label: 'Tindak lanjut berikut' },
              { key: 'saran', label: 'Saran' },
            ]}
            rows={rows.map((r) => {
              const label = r.scoreLabelOverride ?? r.scoreLabel;
              return {
                id: r.id,
                cells: {
                  name: <Link href={`/calon-mitra/${r.id}`}>{r.fullName}</Link>,
                  city: r.city,
                  phone: r.phones[0]?.e164 ?? '-',
                  stage: STAGE[r.stage],
                  source: SOURCE[r.source],
                  pic: isQueue(r.picAccountId) ? (
                    <div className="flex flex-wrap items-center gap-2">
                      {picName(people, r.picAccountId, session.sub)}
                      <Act action={takeFromQueueAction} hidden={{ id: r.id }} className="inline">
                        <Submit tone="secondary">Ambil</Submit>
                      </Act>
                    </div>
                  ) : (
                    picName(people, r.picAccountId, session.sub)
                  ),
                  label: label ? `${LABEL[label]}${r.scoreValue !== null ? ` (${r.scoreValue})` : ''}` : 'belum dinilai',
                  saran: advise(
                    { stage: r.stage, label, createdAt: r.createdAt, openFollowUps: r.followUps.map((f) => f.dueAt), followUpsEver: r._count.followUps, handedOn: r.handovers[0]?.handedOn ?? null },
                    new Date(),
                  ).join('; ') || '-',
                  next: r.nextFollowUpAt ? `${dayLabel(wibDate(r.nextFollowUpAt))}, ${wibClock(r.nextFollowUpAt)}` : 'belum dijadwalkan',
                },
              };
            })}
          />
        )}
      </div>
      {list.total > 0 ? (
        <nav aria-label="Halaman daftar" className="mt-3 flex flex-wrap items-center gap-x-6">
          <p>
            Menampilkan {list.from}-{list.to} dari {list.total}
          </p>
          {list.page > 1 ? (
            <Link variant="action" href={pageHref(list.page - 1)}>
              Sebelumnya
            </Link>
          ) : null}
          {list.page < list.pageCount ? (
            <Link variant="action" href={pageHref(list.page + 1)}>
              Berikutnya
            </Link>
          ) : null}
        </nav>
      ) : null}
    </CrmFrame>
  );
}
