// AK-4a: the presentational pieces of the Ringkasan and Depot screens (Desain Akrab pages 7 to 10). They take
// ready view models, so the live blocks (blocks.tsx) and the kit's samples (kit/screens.tsx) draw the same thing.
import { Suspense } from 'react';

import { AlertCard, DataPanel, Decision } from '@/components/cards';
import { DivergingBars, RankedBars } from '@/components/charts';
import { Chip, DataState, type DataStatus } from '@/components/data-state';
import { Reload } from '@/components/reload';
import { StorefrontIcon } from '@/components/icons';
import { Link } from '@/components/ui';
import { percent, rupiahKira } from '@/lib/read/format';
import type { TargetRow } from '@/lib/ringkasan/model';

import { AskBox } from './ask-box';

export const SECTION = 'border-t border-ink pt-4';

/** A block's own Suspense: its loading state is the fallback, so a slow read never holds the page. */
export function Wait({ title, children }: { title?: string; children: React.ReactNode }) {
  return <Suspense fallback={<DataPanel title={title} status={{ state: 'loading', label: title ?? 'Memuat data', sources: 'Aplikasi Ops HYDROMART' }} />}>{children}</Suspense>;
}

/** The sentence under the title: the figure of yesterday, or the state that stands in for it. */
export function Sentence({ sentence, status }: { sentence: string | null; status?: DataStatus }) {
  return <div className="mt-2 max-w-3xl text-text-2">{status && status.state !== 'normal' ? <DataState status={status} /> : sentence ? <p>{sentence}</p> : null}</div>;
}

/** "Data per 09.30 WIB, Rabu, 18 Nov 2026": basi (older than 15 minutes) is said in its own words. */
export function DataBar({ label, stale }: { label: string; stale: boolean }) {
  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-hm bg-info-bg p-3">
      <Chip kind={stale ? 'stale' : 'note'}>{label}</Chip>
      <Reload>Muat ulang</Reload>
    </div>
  );
}

export type Counter = { value: number | null; label: string };

/** Numbers that wait for a person; a count that could not be read is a dash with its reason, never 0. */
export function Counters({ items }: { items: Counter[] }) {
  return (
    <dl className="mt-3 grid grid-cols-2 gap-3 @min-[48rem]:grid-cols-3">
      {items.map((c) => (
        <div key={c.label} className="flex flex-col-reverse rounded-hm bg-paper p-3">
          <dt className="type-caption text-text-2">{c.label}</dt>
          <dd className="type-kpi text-data">
            {c.value === null ? (
              <>
                <span aria-hidden="true">{'–'}</span>
                <span className="sr-only">belum terbaca</span>
              </>
            ) : (
              c.value
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export type DecisionRow = { key: string; title: string; body?: React.ReactNode; meta: string; action: { label: string; href: string } };

export function DecisionsView({ title, rows, inbox = true, notes = [] }: { title: string; rows: DecisionRow[]; inbox?: boolean; notes?: string[] }) {
  return (
    <section>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 border-b border-rule pb-2">
        <h2 className="type-kicker text-label">{title}</h2>
        {inbox ? (
          <Link variant="action" href="/inbox">
            Buka inbox
          </Link>
        ) : null}
      </div>
      <p className="type-caption mt-2 text-text-2">Paling banyak 3, urut dari yang paling mendesak.</p>
      {notes.map((n) => (
        <div key={n} className="mt-3">
          <Chip kind="empty">{n}</Chip>
        </div>
      ))}
      {rows.length === 0 && notes.length === 0 ? <p className="mt-3 text-text-2">Tidak ada yang menunggu keputusan Anda.</p> : null}
      <ol className="mt-4 flex flex-col gap-5">
        {rows.map((r, i) => (
          <Decision
            key={r.key}
            n={i + 1}
            label="Menunggu persetujuan Anda"
            title={r.title}
            meta={r.meta}
            actions={
              <Link variant="action" arrow href={r.action.href}>
                {r.action.label}
              </Link>
            }
          >
            {r.body}
          </Decision>
        ))}
      </ol>
    </section>
  );
}

export type AlertRow = { key: string; title: string; body: string; source: string; action: { label: string; href: string } };

export function AlertsView({ title, rows, note }: { title: string; rows: AlertRow[]; note?: string }) {
  return (
    <section>
      <h2 className="type-kicker border-b border-rule pb-2 text-label">{title}</h2>
      <div className="mt-4 flex flex-col gap-3">
        {note ? <Chip kind="empty">{note}</Chip> : null}
        {rows.map((a) => (
          <AlertCard key={a.key} tone="action" title={a.title} source={a.source} action={a.action}>
            {a.body}
          </AlertCard>
        ))}
      </div>
    </section>
  );
}

export type TodayModel = { omzet: string; orders: string; at: string };

/** Today so far: always "belum lengkap", never a closed figure, with no comparison line (that comes with AI-AK6). */
export function TodayView({ title, model }: { title: string; model: TodayModel }) {
  return (
    <section className={SECTION}>
      <h2 className="type-h2">{title}</h2>
      <p className="type-kpi mt-3">{model.omzet}</p>
      <p className="type-caption text-text-2">{model.orders}</p>
      <div className="mt-3 flex flex-col gap-2 rounded-hm bg-attention-bg p-3 text-attention-text">
        <Chip kind="partial">Hari berjalan, belum lengkap</Chip>
        <p>Angka hari ini dihitung sampai {model.at} dan akan terus bertambah sampai depot tutup.</p>
      </div>
    </section>
  );
}

export type RankModel = { ranked: TargetRow[]; noTarget: string[]; noData: string[]; current?: string };

/** The league against each depot's daily target, in percent and in rupiah; depots without a target are named under it. */
export function RankView({ model, source }: { model: RankModel; source: string }) {
  const { ranked, noTarget, noData, current } = model;
  return (
    <div className="flex flex-col gap-6">
      {ranked.length > 0 ? (
        <div className="grid min-w-0 gap-8 @min-[64rem]:grid-cols-2">
          <RankedBars league items={ranked.map((r) => ({ name: r.depotId === current ? `${r.name} (depot ini)` : r.name, value: r.pct, label: percent(r.pct), current: r.depotId === current }))} />
          {current ? null : <DivergingBars items={ranked.map((r) => ({ name: r.name, value: r.gap, label: rupiahKira(r.gap, true) }))} />}
        </div>
      ) : (
        <Chip kind="empty">Belum ada depot yang bisa diperingkat</Chip>
      )}
      {noTarget.length > 0 ? <p className="type-caption text-text-2">Belum punya target, tidak diperingkat: {noTarget.join(', ')}.</p> : null}
      {noData.length > 0 ? <p className="type-caption text-text-2">Belum ada data kemarin: {noData.join(', ')}.</p> : null}
      <p className="type-caption text-label">{source}</p>
    </div>
  );
}

/** "Apa jawaban AI ...?": the question box, or the Mati state while the assistant's key is not set. */
export function AskView({ title, ready, depot }: { title: string; ready: boolean; depot?: string }) {
  return (
    <section className={SECTION}>
      <h2 className="type-h2">{title}</h2>
      <div className="mt-3">
        {ready ? (
          <AskBox depot={depot} />
        ) : (
          <div className="flex flex-col items-start gap-2 rounded-hm bg-paper p-4">
            <Chip kind="off">Mati</Chip>
            <p>Tanya AI belum dinyalakan</p>
          </div>
        )}
      </div>
    </section>
  );
}

/** The depot's name block: storefront icon, name, "<kode>." and the hold chip (shown only while held). */
export function DepotHeader({ name, code, holdSince }: { name: string; code: string | null; holdSince: string | null }) {
  return (
    <div className="mt-3 flex flex-wrap items-center gap-4 rounded-hm bg-paper p-4">
      <span className="flex size-12 shrink-0 items-center justify-center rounded-control bg-info-bg text-accent">
        <StorefrontIcon className="size-7" />
      </span>
      <div className="flex min-w-0 flex-col gap-1">
        <h1 className="type-display">{name}</h1>
        {code ? <p className="type-caption text-text-2">{code}.</p> : null}
        {holdSince ? <Chip kind="attention">Quality hold sejak {holdSince}</Chip> : null}
      </div>
    </div>
  );
}
