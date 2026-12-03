// AK-4c: the presentational pieces of the Calon mitra board (Desain Akrab pages 14 and 15). They take ready view models, so
// the live blocks (blocks.tsx) and the kit's samples draw the same thing. Every block is a white card on the grey page whose
// title is the question (questions.ts).
import { Chip } from '@/components/data-state';
import { CheckCircleIcon, CheckIcon, ClockIcon, EyeOffIcon, InfoIcon } from '@/components/icons';
import { Button, FOCUS, Link, SECONDARY_LOOK } from '@/components/ui';
import type { ProspectStage } from '@/generated/prisma/client';
import { KIND_TITLE, MAX_DISMISS_NOTE } from '@/lib/crm/suggestions';
import { type Card as CardModel, type Lost, type OnTime, type SourceGroup, B2B_CONTACT, ON_TIME_TARGET, sourceLine } from '@/lib/crm/board';
import { LABEL, STAGE, WON_CHIP } from '@/lib/crm/labels';
import { dayLabel, dayMonth, monthLabel } from '@/lib/read/format';

import { ATTRIBUTION, kabKotaOf, type Peluang } from '@/lib/area/peluang';
import { count } from '@/lib/read/format';

import { Card } from '../ringkasan/views';
import { MoveStage } from './move-stage';
import { CM } from './questions';

type Action = ((form: FormData) => Promise<void>) | string;

export function HeadView({ sentence, canAdd }: { sentence: string | null; canAdd: boolean }) {
  return (
    <>
      <div className="mt-4 flex flex-wrap items-start justify-between gap-3">
        <h1 className="type-display">{CM.page}</h1>
        {canAdd ? (
          <Link variant="primary" href="/calon-mitra/baru" arrow>
            {CM.add}
          </Link>
        ) : null}
      </div>
      {sentence ? <p className="mt-2 max-w-3xl">{sentence}</p> : null}
      <p className="type-caption mt-2 max-w-3xl text-text-2">{CM.note}</p>
    </>
  );
}

export function SourcesView({ since, today, groups }: { since: string; today: string; groups: { group: string; count: number; perLead: string }[] }) {
  const top = Math.max(...groups.map((g) => g.count), 1);
  return (
    <Card title={CM.sources} caption={`${dayMonth(since)} s.d. ${dayMonth(today)}.`}>
      <ul className="flex flex-col gap-4">
        {groups.map((g) => (
          <li key={g.group} className="flex flex-col gap-1">
            <div className="flex justify-between gap-3">
              <span className="font-semibold">{g.group}</span>
              <strong>{g.count} lead</strong>
            </div>
            <span aria-hidden="true" className="block h-2 w-full overflow-hidden rounded-pill bg-range">
              <span className="block h-full rounded-pill bg-data" style={{ width: `${(g.count / top) * 100}%` }} />
            </span>
            <span className="type-caption text-text-2">{g.perLead}</span>
          </li>
        ))}
      </ul>
      <p className="type-caption mt-4 text-text-2">CRM dan laporan iklan, {monthLabel(since)}. Biaya pameran dibagi jumlah lead pameran. Minggu dihitung pada bulan hari Seninnya.</p>
    </Card>
  );
}

export function OnTimeView({ m }: { m: OnTime }) {
  const pct = m.of === 0 ? null : Math.round((m.onTime / m.of) * 100);
  const last = m.lastWeek;
  return (
    <Card title={CM.onTime}>
      <p className="mb-3">
        <Chip kind={m.complete ? 'complete' : 'partial'}>{m.complete ? 'Lengkap' : 'Belum lengkap'}</Chip>
      </p>
      {pct === null ? (
        <p className="text-text-2">Belum ada lead masuk {dayLabel(m.day)}, jadi belum ada yang dihitung.</p>
      ) : (
        <>
          <p>
            <strong className="type-kpi text-data">
              {m.onTime} dari {m.of}
            </strong>{' '}
            lead kemarin
          </p>
          <p className="mt-2">
            {pct}% dikontak dalam 2 jam kerja. Target {ON_TIME_TARGET}%.
          </p>
          <span aria-hidden="true" className="relative mt-2 block h-2 w-full rounded-pill bg-range">
            <span className="absolute inset-y-0 left-0 rounded-pill bg-data" style={{ width: `${pct}%` }} />
            <span className="absolute -inset-y-1 w-0.5 bg-ink" style={{ left: `${ON_TIME_TARGET}%` }} />
          </span>
          <p className="mt-2">
            {dayLabel(last.day).split(' ')[0]} lalu {last.onTime} dari {last.of}.
          </p>
        </>
      )}
      <p className="type-caption mt-4 text-label">CRM. {dayLabel(m.day)}. Jam kerja Senin sampai Sabtu, 08.00 s.d. 17.00 WIB.</p>
    </Card>
  );
}

const SCORE: Record<'HOT' | 'WARM' | 'COLD', 'complete' | 'stale' | 'cool'> = { HOT: 'complete', WARM: 'stale', COLD: 'cool' };

/** A lead's name: bold ink, underlined on hover and focus (PDF page 14), still the link to its page. */
const NAME = `text-ink no-underline hover:underline focus-visible:underline ${FOCUS}`;

/** "Saran AI, bukan keputusan" (PDF pages 14 and 15): the text, its basis, Terima, and Abaikan with a note that is required. */
function SuggestionView({ c, accept, dismiss, next }: { c: CardModel & { suggestion: NonNullable<CardModel['suggestion']> }; accept: Action; dismiss: Action; next?: string }) {
  const { suggestion: s } = c;
  const hidden = (
    <>
      <input type="hidden" name="id" value={c.id} />
      <input type="hidden" name="suggestionId" value={s.id} />
      {next ? <input type="hidden" name="next" value={next} /> : null}
    </>
  );
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-hm bg-info-bg p-3">
      <p className="type-label flex items-center gap-2 text-accent">
        <InfoIcon className="size-4 shrink-0" />
        {KIND_TITLE}
      </p>
      <p className="font-bold text-ink [overflow-wrap:anywhere]">{s.text}.</p>
      <p className="type-caption text-text-2 [overflow-wrap:anywhere]">Dasar: {s.basis}.</p>
      <form action={accept}>
        {hidden}
        <Button type="submit" variant="primary" className="w-full">
          Terima
          <CheckIcon className="size-5 shrink-0" />
        </Button>
      </form>
      <details>
        <summary className={SECONDARY_LOOK}>Abaikan</summary>
        <form action={dismiss} className="mt-2 flex flex-col gap-2">
          {hidden}
          <label className="flex flex-col gap-1">
            <span className="type-caption text-ink">Catatan (wajib, paling banyak {MAX_DISMISS_NOTE} huruf)</span>
            <textarea name="note" required maxLength={MAX_DISMISS_NOTE} rows={2} className="w-full rounded-hm border border-ink bg-surface p-2 text-ink" />
          </label>
          <Button type="submit" variant="secondary" className="w-full">
            Abaikan saran
          </Button>
        </form>
      </details>
    </div>
  );
}

export function LeadCardView({ c, action, take, next, accept, dismiss }: { c: CardModel; action: Action | null; take?: Action; next?: string; accept?: Action; dismiss?: Action }) {
  const title = (
    <h4 className="font-bold">
      <a href={`/calon-mitra/${c.id}`} className={NAME}>
        {c.name}
      </a>
    </h4>
  );
  // A won lead is the short card of PDF page 14: the chip, the name, where it came from and what it waits for.
  if (c.won) {
    return (
      <li className="flex min-w-0 flex-col items-start gap-2 rounded-hm border border-rule bg-paper p-3">
        <Chip kind="complete">{WON_CHIP}</Chip>
        {title}
        <p className="type-caption text-text-2">
          {c.city}. {sourceLine(c.group, c.referralCode)}
        </p>
        <p className="text-ink">{c.won}</p>
      </li>
    );
  }
  return (
    <li className="flex min-w-0 flex-col gap-2 rounded-hm border border-rule bg-paper p-3">
      {title}
      <p className="type-caption text-text-2">
        {c.city}. Sumber: {sourceLine(c.group, c.referralCode)}
      </p>
      <p className="type-caption text-label">
        {c.pic ? `PIC ${c.pic}` : 'PIC Belum ditugaskan'}. Masuk {c.ago}.
      </p>
      {c.phone ? (
        <p className="type-caption flex items-center gap-1 text-label">
          <EyeOffIcon className="size-4 shrink-0" />
          <span className="sr-only">Nomor disamarkan: </span>
          <span>{c.phone}</span>
        </p>
      ) : null}
      {c.publicContact ? <p className="type-caption text-label">{B2B_CONTACT}</p> : null}
      {c.slaLate ? <Chip kind="attention">Lewat SLA kontak pertama</Chip> : null}
      {c.duplicate ? (
        <>
          <Chip kind="attention">Kemungkinan duplikat</Chip>
          <p className="type-caption text-text-2">
            Nomor sama dengan {c.duplicate.name} ({STAGE[c.duplicate.stage]})
          </p>
        </>
      ) : null}
      {c.cooling ? (
        <p className="type-caption flex gap-2 rounded-hm border border-rule p-3 text-ink">
          {c.cooling.ready ? <CheckCircleIcon className="mt-0.5 size-4 shrink-0 text-accent" /> : <ClockIcon className="mt-0.5 size-4 shrink-0 text-attention-text" />}
          <span>
            {c.cooling.lead} <strong>{c.cooling.rule}</strong>.
          </span>
        </p>
      ) : null}
      {c.score.deferred ? <Chip kind="empty">Skor ditunda</Chip> : c.score.label ? <Chip kind={SCORE[c.score.label]}>Skor AI: {LABEL[c.score.label]}</Chip> : null}
      {c.reasons.length > 0 ? (
        <>
          <p className="type-label text-ink">Alasan skor</p>
          <ul className="type-caption list-disc pl-4 text-ink">
            {c.reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </>
      ) : null}
      {c.suggestion && accept && dismiss ? (
        <SuggestionView c={{ ...c, suggestion: c.suggestion }} accept={accept} dismiss={dismiss} next={next} />
      ) : (
        <p className="type-caption text-ink">
          <strong>Berikutnya:</strong> {c.next}
          {c.pic === null ? (
            <>
              {' '}
              <Link variant="inline" href={`/calon-mitra/${c.id}#pic`}>
                Tugaskan PIC
              </Link>
            </>
          ) : null}
        </p>
      )}
      {c.pic === null && take ? (
        <form action={take}>
          <input type="hidden" name="id" value={c.id} />
          <Button type="submit" variant="secondary" size="small">
            Ambil
          </Button>
        </form>
      ) : null}
      {action !== null ? <MoveStage id={c.id} name={c.name} current={c.stage} options={c.moves} labels={STAGE} action={action} next={next} /> : null}
    </li>
  );
}

export type Column = { stage: ProspectStage; count: number; cards: CardModel[] };

/** The board: on a phone the stage chips (scrollable) above stacked columns; from 64rem a grid of four columns in two rows. */
export function BoardView({ columns, action, take, next, accept, dismiss }: { columns: Column[]; action: Action | null; take?: Action; next?: string; accept?: Action; dismiss?: Action }) {
  return (
    <Card title={CM.board} caption={CM.boardCaption}>
      <ul aria-label="Tahap" className="-mx-1 mb-3 flex gap-2 overflow-x-auto px-1 pb-1 @min-[64rem]:hidden">
        {columns.map((col) => (
          <li key={col.stage} className="shrink-0">
            <Link variant="action" href={`#tahap-${col.stage}`} className="rounded-pill border border-ink bg-paper px-3 font-bold text-ink! no-underline!">
              {STAGE[col.stage]} ({col.count})
            </Link>
          </li>
        ))}
      </ul>
      <div className="flex flex-col gap-6 @min-[64rem]:grid @min-[64rem]:grid-cols-4 @min-[64rem]:gap-4">
        {columns.map((col) => (
          <div key={col.stage} id={`tahap-${col.stage}`} className="min-w-0 @min-[64rem]:rounded-hm @min-[64rem]:bg-surface @min-[64rem]:p-3">
            <h3 className="type-h3 flex justify-between gap-2">
              <span className="font-bold">{STAGE[col.stage]}</span>
              <span>{col.count}</span>
            </h3>
            {col.cards.length === 0 ? (
              col.stage === 'ONBOARDING' ? (
                <p className="type-caption mt-2 rounded-hm border border-dashed border-ink p-3">{CM.onboardingEmpty}</p>
              ) : (
                <p className="type-caption mt-2 text-text-2">Belum ada calon mitra di tahap ini.</p>
              )
            ) : (
              <ul className="mt-2 flex flex-col gap-2">
                {col.cards.map((c) => (
                  <LeadCardView key={c.id} c={c} action={action} take={take} next={next} accept={accept} dismiss={dismiss} />
                ))}
              </ul>
            )}
            {col.count > col.cards.length ? (
              <p className="type-caption mt-2 text-text-2">
                Menampilkan {col.cards.length} dari {col.count}. Pakai saringan untuk mempersempit.
              </p>
            ) : null}
          </div>
        ))}
      </div>
    </Card>
  );
}

export type LostRow = Pick<Lost, 'id' | 'name' | 'city'> & { group: SourceGroup; lostDay: string; reason: string | null };

export function LostView({ rows }: { rows: LostRow[] }) {
  return (
    <Card title={CM.lost} caption="30 hari terakhir.">
      {rows.length === 0 ? (
        <p className="text-text-2">Tidak ada lead yang kalah dalam 30 hari terakhir.</p>
      ) : (
        <ul className="divide-y divide-rule">
          {rows.map((r) => (
            <li key={r.id} className="py-3 first:pt-0 last:pb-0">
              <p className="font-bold">
                <a href={`/calon-mitra/${r.id}`} className={NAME}>
                  {r.name}
                </a>
              </p>
              <p className="type-caption text-text-2">
                {r.city}. {r.group}. Kalah {r.lostDay}, {r.reason ?? 'alasan belum dicatat'}
              </p>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

const km = new Intl.NumberFormat('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const nearest = (r: { km: number | null; leads: number }) => `${r.km === null ? 'Jarak belum ada' : `Depot terdekat ${km.format(r.km)} km`}. Lead aktif: ${r.leads}`;

/** "Kecamatan mana yang paling berpeluang?": the six with the most potential that no depot is near, then the ones with a lead and no household data. */
export function PeluangView({ p }: { p: Pick<Peluang, 'ranked' | 'waiting' | 'source'> }) {
  const top = Math.max(p.ranked[0]?.galonPerDay ?? 0, 1);
  return (
    <Card title={CM.peluang} caption={CM.peluangNote} link={{ label: 'Lihat wilayah', href: '/wilayah' }}>
      {p.ranked.length === 0 && p.waiting.length === 0 ? <p className="text-text-2">Belum ada kecamatan yang bisa diperingkat.</p> : null}
      <ol className="flex flex-col divide-y divide-rule">
        {p.ranked.map((r, i) => (
          <li key={r.code} className="flex flex-col gap-1 py-3 first:pt-0">
            <span>
              {i + 1}. <strong>{r.name}</strong>
              {kabKotaOf(r.code) ? `, ${kabKotaOf(r.code)}` : ''}
            </span>
            <strong>{count(Math.round(r.galonPerDay ?? 0), 'galon per hari')}</strong>
            <span aria-hidden="true" className="block h-2 w-full overflow-hidden rounded-pill bg-range">
              <span className="block h-full rounded-pill bg-data" style={{ width: `${((r.galonPerDay ?? 0) / top) * 100}%` }} />
            </span>
            <span className="type-caption text-text-2">{nearest(r)}</span>
          </li>
        ))}
      </ol>
      {p.waiting.length > 0 ? (
        <ul className="flex flex-col divide-y divide-rule border-t border-rule">
          {p.waiting.map((r) => (
            <li key={r.code} className="flex flex-col gap-1 py-3 last:pb-0">
              <span className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  <strong>{r.name}</strong>
                  {kabKotaOf(r.code) ? `, ${kabKotaOf(r.code)}` : ''}
                </span>
                <Chip kind="attention">Data belum cukup</Chip>
              </span>
              <span className="type-caption text-text-2">Data rumah tangga kecamatan ini belum masuk model; tidak diperingkat.</span>
              <span className="type-caption text-text-2">{nearest(r)}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="type-caption mt-4 text-label">{p.source}</p>
      <p className="type-caption text-label">{ATTRIBUTION}</p>
    </Card>
  );
}
