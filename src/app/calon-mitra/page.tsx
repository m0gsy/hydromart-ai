import type { Metadata } from 'next';

import { DenseTable } from '@/components/cards';
import { EmptyNote } from '@/components/data-state';
import { Link } from '@/components/ui';
import { prisma } from '@/lib/db';
import { advise } from '@/lib/crm/advice';
import { LABEL, SOURCE, STAGE, STAGES } from '@/lib/crm/labels';
import { listProspects, summary, type ListFilter } from '@/lib/crm/queries';
import { dayLabel, wibClock, wibDate } from '@/lib/read/format';

import { SummaryView } from './summary-view';
import { blocked, CrmFrame, one, openCrm, Pick, Result, shortId, SubNav, Submit } from './ui';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Calon mitra' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const has = (table: object, v: string | undefined) => (v !== undefined && Object.hasOwn(table, v) ? v : undefined);

/**
 * AI-13b: the pipeline, with stage counts, filters and a search by name, city or phone. A person
 * with aggregate access only sees the summary here (no name, no phone).
 */
export default async function CalonMitraPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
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
        <SummaryView s={await summary(prisma, ids, new Date())} me={session.sub} />
      </CrmFrame>
    );
  }

  const filter: ListFilter = {
    stage: has(STAGE, one(q.stage)) as ListFilter['stage'],
    source: has(SOURCE, one(q.source)) as ListFilter['source'],
    label: has(LABEL, one(q.label)) as ListFilter['label'],
    pic: UUID.test(one(q.pic) ?? '') ? one(q.pic) : undefined,
    q: one(q.q)?.slice(0, 80),
  };
  const { rows, stageCounts, pics } = await listProspects(prisma, ids, filter);
  const total = Object.values(stageCounts).reduce((a, b) => a + b, 0);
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
          options={Object.fromEntries(pics.map((p) => [p, p === session.sub ? 'Anda' : shortId(p)]))}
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
                  pic: r.picAccountId === session.sub ? 'Anda' : shortId(r.picAccountId),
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
    </CrmFrame>
  );
}
