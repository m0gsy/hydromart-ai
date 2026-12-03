// The Desain Akrab kit's charts. Every one stands beside text that carries its numbers (a value, a
// summary sentence or a label per bar), so the drawing itself is hidden from assistive
// technology; the heat grid, whose pattern no label says, names its peak instead.
//
// One hue for data (the data blue), the attention orange only for "under target", and colours
// that must be told apart also differ in lightness (blue against light orange, never red against
// green).

const pct = (n: number) => `${Math.max(0, Math.min(100, n))}%`;

/** Points of a series scaled into a box; a null is a gap in the data and breaks the line. */
function scale(points: (number | null)[], width: number, height: number, lo: number, hi: number, pad = 0) {
  const span = hi - lo || 1;
  const step = points.length > 1 ? (width - 2 * pad) / (points.length - 1) : 0;
  return points.map((v, i) =>
    v === null ? null : { x: pad + i * step, y: height - pad - ((v - lo) / span) * (height - 2 * pad) },
  );
}

/** SVG path data for scaled points, one segment per unbroken run. */
function path(scaled: ({ x: number; y: number } | null)[]) {
  let d = '';
  let pen = false;
  for (const p of scaled) {
    if (!p) {
      pen = false;
      continue;
    }
    d += `${pen ? 'L' : 'M'}${p.x.toFixed(2)} ${p.y.toFixed(2)} `;
    pen = true;
  }
  return d.trim();
}

/** Seven days as a line without axes; the dot is the last day. */
export function Sparkline({ points, delta }: { points: number[]; /** The change, written out: "naik 5,7% dari Selasa lalu". */ delta?: string }) {
  // No points: nothing to draw (Math.min of nothing is Infinity, and the path would be NaN).
  if (points.length === 0) return null;
  const lo = Math.min(...points);
  const hi = Math.max(...points);
  // A flat week sits in the middle rather than on the floor.
  const scaled = scale(points, 72, 24, hi === lo ? lo - 1 : lo, hi === lo ? hi + 1 : hi, 3);
  const last = scaled.at(-1);
  return (
    <span className={`inline-flex items-center gap-2 ${delta ? 'min-w-0' : 'shrink-0'}`}>
      <svg viewBox="0 0 72 24" aria-hidden="true" focusable="false" className="h-6 w-18 shrink-0">
        <path d={path(scaled)} fill="none" className="stroke-data" strokeWidth="1.5" strokeLinejoin="round" />
        {last ? <circle cx={last.x} cy={last.y} r="2.5" className="fill-data" /> : null}
      </svg>
      {delta ? <span className="type-label min-w-0 text-ink">{delta}</span> : null}
    </span>
  );
}

/**
 * Bar = actual, upright line = target, ground = the range from 0 to `max`. The scale is the
 * largest of the three, so neither the bar nor the target line can leave the track.
 */
export function Bullet({
  value,
  target,
  max,
  maxLabel = 'max',
}: {
  value: number;
  target: number;
  max: number;
  /** What the grey track ends at, in words: "Rp11 jt". */
  maxLabel?: string;
}) {
  const top = Math.max(max, target, value) || 1;
  return (
    <div className="min-w-0">
      <div aria-hidden="true" className="relative h-5 w-full overflow-hidden rounded-sm bg-range">
        <div className="absolute inset-y-1.5 left-0 bg-data" style={{ width: pct((value / top) * 100) }} />
        {/* The target line stays inside the track, even at the very end of it. */}
        <div className="absolute inset-y-0 w-0.5 bg-ink" style={{ left: `min(${pct((target / top) * 100)}, calc(100% - 2px))` }} />
      </div>
      <p className="type-caption mt-1 text-label">Batang biru: aktual. Garis hitam: target. Jalur abu: 0 s.d. {maxLabel}.</p>
    </div>
  );
}

export type RankedItem = {
  name: string;
  /** Percent of target. */
  value: number;
  label: string;
  note?: string;
  /** The item the page is about; in a league its bar alone is in the data blue. */
  current?: boolean;
};

/**
 * Ranked bars: name, bar, value, and a dashed line at the 100% target. `league` greys every bar
 * but the current one. Names sit above the bar, or beside it where there is room.
 */
export function RankedBars({
  items,
  league = false,
  line = 'target 100%',
}: {
  items: RankedItem[];
  league?: boolean;
  /** What the dashed 100% line stands for. */
  line?: string;
}) {
  const top = Math.max(100, ...items.map((i) => i.value));
  // The bar may use the row less the room its label needs.
  const at = (v: number) => `calc((100% - 5rem) * ${v / top})`;
  return (
    <div className="@container">
      <ol className="flex min-w-0 flex-col gap-3">
        {items.map((item) => (
          <li key={item.name} className="grid min-w-0 gap-1 @min-[30rem]:grid-cols-[minmax(0,14rem)_minmax(0,1fr)] @min-[30rem]:gap-4">
            <span className="type-label text-ink">{item.name}</span>
            <span>
              <span className="relative block h-6">
                <span
                  aria-hidden="true"
                  className={`absolute top-1 left-0 h-4 rounded-sm ${league && !item.current ? 'bg-band' : 'bg-data'}`}
                  style={{ width: at(item.value) }}
                />
                <span aria-hidden="true" className="absolute inset-y-0 border-l-2 border-dashed border-ink" style={{ left: at(100) }} />
                {/* The label starts past whichever is further, the bar or the dashed line, so the line never runs through it. */}
                <span className="type-label absolute top-1/2 ml-2 -translate-y-1/2 whitespace-nowrap text-ink" style={{ left: `max(${at(item.value)}, ${at(100)})` }}>
                  {item.label}
                </span>
              </span>
              {item.note ? <span className="type-caption block text-text-2">{item.note}</span> : null}
            </span>
          </li>
        ))}
      </ol>
      <p className="type-caption mt-2 flex items-center gap-2 text-label">
        <span aria-hidden="true" className="h-3 border-l-2 border-dashed border-ink" />
        garis putus = {line}
      </p>
    </div>
  );
}

export type DivergingItem = { name: string; value: number | null; label: string };

/** Each depot's gap to target: blue to the right above it, light orange to the left below it. */
export function DivergingBars({ items }: { items: DivergingItem[] }) {
  const top = Math.max(...items.map((i) => Math.abs(i.value ?? 0)), 1);
  return (
    <div className="min-w-0">
      <div className="relative">
        <span aria-hidden="true" className="absolute inset-y-0 left-1/2 border-l-2 border-ink" />
        <ul className="flex flex-col gap-2">
          {items.map((item) => {
            const v = item.value;
            const width = v === null ? '0%' : pct((Math.abs(v) / top) * 100);
            return (
              <li key={item.name}>
                <span className="type-label block text-ink">{item.name}</span>
                {v === null ? (
                  <span className="type-caption block rounded-control border border-dashed border-attention-fill px-2 py-1 text-attention-text">{item.label}</span>
                ) : (
                  <span className="grid grid-cols-2 items-center">
                    <span className="flex justify-end">
                      {v < 0 ? (
                        <span aria-hidden="true" className="h-3 rounded-l-sm bg-attention-fill" style={{ width }} />
                      ) : (
                        <span className="type-label min-w-0 pr-1 text-data">{item.label}</span>
                      )}
                    </span>
                    <span className="flex">
                      {v < 0 ? (
                        <span className="type-label min-w-0 pl-1 text-attention-text">{item.label}</span>
                      ) : (
                        <span aria-hidden="true" className="h-3 rounded-r-sm bg-data" style={{ width }} />
                      )}
                    </span>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      </div>
      <p aria-hidden="true" className="type-caption text-center text-label">
        garis tegak = target
      </p>
    </div>
  );
}

export type Multiple = {
  name: string;
  points: (number | null)[];
  last: string;
  /** The bold lead of the caption ("103%"), before `last`. */
  strong?: string;
  /** The caption is the amber "not complete" one: bold amber. Any other caption is ink. */
  below?: boolean;
};

/** One small chart per depot on one shared scale, with the 90 to 110% target band. */
export function SmallMultiples({ items, lo = 30, hi = 130 }: { items: Multiple[]; lo?: number; hi?: number }) {
  const y = (v: number) => 40 - ((v - lo) / (hi - lo)) * 40;
  return (
    <div className="grid min-w-0 grid-cols-1 gap-x-4 gap-y-6 @min-[48rem]:grid-cols-3 @min-[80rem]:grid-cols-5">
      {items.map((item) => {
        const scaled = scale(item.points, 120, 40, lo, hi);
        const last = scaled.at(-1);
        return (
          <div key={item.name} className="min-w-0">
            <p className="type-h3">{item.name}</p>
            <p className={`type-caption ${item.below ? 'font-semibold text-attention-text' : 'text-ink'}`}>
              {item.strong ? <strong>{item.strong}</strong> : null} {item.last}
            </p>
            <svg viewBox="0 0 120 40" aria-hidden="true" focusable="false" className="mt-2 h-9 w-full" preserveAspectRatio="none">
              <rect x="0" y={y(110)} width="120" height={y(90) - y(110)} className="fill-band" />
              <path d={`M0 ${y(100)} H120`} className="stroke-compare" strokeDasharray="2 2" vectorEffect="non-scaling-stroke" />
              <path d={path(scaled)} fill="none" className="stroke-data" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
              {last ? <circle cx={last.x - 1.5} cy={last.y} r="1.5" className="fill-data" /> : null}
            </svg>
          </div>
        );
      })}
    </div>
  );
}

const SEQ = [
  'bg-(--hm-seq-1)',
  'bg-(--hm-seq-2)',
  'bg-(--hm-seq-3)',
  'bg-(--hm-seq-4)',
  'bg-(--hm-seq-5)',
  'bg-(--hm-seq-6)',
  'bg-(--hm-seq-7)',
];

/** Hour by day in one hue, seven steps of lightness. */
export function HeatGrid({ days, hours, values, unit }: { days: string[]; hours: string[]; values: number[][]; unit: string }) {
  const flat = values.flat();
  // No readings: the state wrapper around a grid says "Kosong"; the grid itself draws nothing.
  if (flat.length === 0 || hours.length === 0) return null;
  const lo = Math.min(...flat);
  const hi = Math.max(...flat);
  const level = (v: number) => Math.min(6, Math.floor(((v - lo) / (hi - lo || 1)) * 7));
  const peakAt = flat.indexOf(hi);
  const peak = `${days[Math.floor(peakAt / hours.length)]} ${hours[peakAt % hours.length]}`;
  // Axis labels sit inside the plot: the first at its left edge, the last at its right edge.
  const shown = hours.map((_, i) => i).filter((i) => i % 3 === 0);
  const first = shown[0];
  const last = shown.at(-1);
  return (
    <div className="min-w-0">
      <div role="img" aria-label={`${lo} s.d. ${hi} ${unit} per jam; paling ramai ${peak}, ${hi} ${unit}`} className="flex flex-col gap-0.5">
        <div className="relative ml-9 h-5" aria-hidden="true">
          {shown.map((i) => (
            <span
              key={hours[i]}
              className={`type-caption absolute top-0 whitespace-nowrap text-label ${i === first || i === last ? '' : '-translate-x-1/2'}`}
              style={i === first ? { left: 0 } : i === last ? { right: 0 } : { left: `${((i + 0.5) / hours.length) * 100}%` }}
            >
              {hours[i]}
            </span>
          ))}
        </div>
        {days.map((day, d) => (
          <div key={day} className="flex gap-0.5" aria-hidden="true">
            <span className="type-caption w-9 shrink-0 text-label">{day}</span>
            <div className="grid min-w-0 flex-1 gap-0.5" style={{ gridTemplateColumns: `repeat(${hours.length}, minmax(0, 1fr))` }}>
              {hours.map((hour, h) => (
                <span key={hour} className={`h-6 ${SEQ[level(values[d]?.[h] ?? lo)]}`} />
              ))}
            </div>
          </div>
        ))}
      </div>
      <p aria-hidden="true" className="type-caption mt-2 flex items-center gap-2 text-label">
        Lebih sepi
        <span className="flex h-2.5 shrink-0 gap-px overflow-hidden rounded-sm">
          {SEQ.map((c) => (
            <span key={c} className={`h-full w-4 ${c}`} />
          ))}
        </span>
        Lebih ramai
      </p>
    </div>
  );
}

/**
 * A daily series as percent of target over the 90 to 110% band, with an optional dated marker (such as
 * the start of a quality hold) and the last value spelled out. A null point is a gap: the line breaks there.
 *
 * The whole chart is aria-hidden: the caller must say what it shows in text next to it (the
 * depot page does: the trend, the target band and the last value), or a screen reader gets
 * nothing.
 */
export function TrendChart({
  points,
  ticks,
  marker,
  last,
}: {
  points: (number | null)[];
  /** Dates under the axis, by index. */
  ticks: { at: number; label: string }[];
  marker?: { at: number; label: string };
  last: string;
}) {
  const known = points.filter((p): p is number => p !== null);
  const lo = Math.min(40, ...known) - 5;
  const hi = Math.max(115, ...known) + 5;
  const y = (v: number) => ((hi - v) / (hi - lo)) * 100;
  // One point sits on the left edge instead of dividing by zero.
  const x = (i: number) => (points.length > 1 ? (i / (points.length - 1)) * 100 : 0);
  // The last day that has a value: the dot and the label sit there, even when the days after it are gaps.
  const end = points.findLastIndex((p) => p !== null);
  const endY = y(points[end] ?? 0);
  // Under the band (PDF): the end dot and its label turn amber.
  const under = (points[end] ?? 100) < 90;
  return (
    <div aria-hidden="true" className="relative mt-8 mr-3 mb-6 ml-10 h-44">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" focusable="false" className="absolute inset-0 size-full overflow-visible">
        <rect x="0" y={y(110)} width="100" height={y(90) - y(110)} className="fill-band" />
        <path d={`M0 ${y(50)} H100`} className="stroke-rule" vectorEffect="non-scaling-stroke" />
        {marker ? (
          <path
            d={`M${x(marker.at)} -12 V100`}
            className="stroke-annot"
            strokeDasharray="3 3"
            vectorEffect="non-scaling-stroke"
          />
        ) : null}
        <path d={path(points.map((v, i) => (v === null ? null : { x: x(i), y: y(v) })))} fill="none" className="stroke-data" strokeWidth="2" vectorEffect="non-scaling-stroke" />
      </svg>
      {end >= 0 ? <span className={`absolute size-2.5 -translate-1/2 rounded-full ${under ? 'bg-annot' : 'bg-data'}`} style={{ left: `${x(end)}%`, top: `${endY}%` }} /> : null}
      <span className="type-caption absolute right-0 max-w-full -translate-y-full text-right text-accent" style={{ top: `${y(110)}%` }}>
        pita target 90 s.d. 110%
      </span>
      {marker ? (
        <span
          className={`type-kicker absolute max-w-[60%] break-words text-ink ${x(marker.at) > 50 ? '-translate-x-full pr-2' : 'pl-2'}`}
          style={{ left: `${x(marker.at)}%`, top: '-2rem' }}
        >
          {marker.label}
        </span>
      ) : null}
      {end >= 0 ? (
        <span className={`type-label absolute -translate-x-full -translate-y-full whitespace-nowrap pb-2 ${under ? 'text-attention-text' : 'text-accent'}`} style={{ left: `${x(end)}%`, top: `${endY}%` }}>
          {last}
        </span>
      ) : null}
      {[100, 50].map((v) => (
        <span key={v} className="type-caption absolute -left-10 -translate-y-1/2 text-label" style={{ top: `${y(v)}%` }}>
          {v}%
        </span>
      ))}
      {ticks.map((t) => (
        <span
          key={t.label}
          className={`type-caption absolute top-full mt-1 whitespace-nowrap text-label ${x(t.at) >= 90 ? '-translate-x-full' : x(t.at) <= 10 ? '' : '-translate-x-1/2'}`}
          style={{ left: `${x(t.at)}%` }}
        >
          {t.label}
        </span>
      ))}
    </div>
  );
}

/** A round step for about four gridlines over `span` (1, 2, 5 times a power of ten). */
function niceStep(span: number): number {
  const raw = span / 4;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const f = raw / pow;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * pow;
}

export type ChartMark = { at: number; text: string };

/**
 * The month's omzet per day (line, millions on the axis) with the daily target (dashed), HQ's notes as dashed vertical
 * lines, and under it the gap to the target per day (blue above, light orange below). A null value is a gap: no point,
 * no bar. The last day, when `partialLast`, is drawn dotted, hollow and its bar light: it is still running.
 *
 * Aria-hidden like the other charts: the caller writes the figures beside it. From 48rem: the gap panel, the labels on
 * the chart and a tick every few days. On a phone (PDF page 8): the line alone, three ticks (first, middle, last), and a
 * number on each note's line; the caller lists the notes and says the rest in a sentence under the chart.
 */
export function DailyChart({
  values,
  target,
  partialLast,
  partialLabel,
  labels,
  marks,
  targetLabel,
  gapLabel,
}: {
  values: (number | null)[];
  target: number | null;
  partialLast: boolean;
  partialLabel: string;
  /** One label per day, "17 Nov": the ticks are chosen from them. */
  labels: string[];
  marks: ChartMark[];
  targetLabel: string;
  gapLabel: (n: number) => string;
}) {
  const n = values.length;
  const known = values.filter((v): v is number => v !== null);
  if (n === 0 || known.length === 0) return null;
  const x = (i: number) => ((i + 0.5) / n) * 100;
  const all = target === null ? known : [...known, target];
  const step = niceStep(Math.max(...all) - Math.min(...all) || Math.max(...all) || 1);
  const lo = Math.floor((Math.min(...all) - step / 2) / step) * step;
  const hi = Math.ceil((Math.max(...all) + step / 2) / step) * step;
  const y = (v: number) => ((hi - v) / (hi - lo)) * 100;
  const gridAt = Array.from({ length: Math.round((hi - lo) / step) + 1 }, (_, i) => lo + i * step).filter((v) => v > lo);
  const solid = values.map((v, i) => (partialLast && i === n - 1 ? null : v));
  const lastKnownBefore = partialLast ? values.slice(0, n - 1).reduce<number | null>((a, v, i) => (v === null ? a : i), null) : null;
  const dotted = partialLast && values[n - 1] !== null && lastKnownBefore !== null && lastKnownBefore === n - 2 ? values.map((v, i) => (i === n - 2 || i === n - 1 ? v : null)) : null;
  const line = (vs: (number | null)[]) => path(vs.map((v, i) => (v === null ? null : { x: x(i), y: y(v) })));
  const gaps = target === null ? [] : values.map((v) => (v === null ? null : v - target));
  const gapKnown = gaps.filter((g): g is number => g !== null);
  const gMax = Math.max(0, ...gapKnown);
  const gMin = Math.min(0, ...gapKnown);
  const gy = (g: number) => ((gMax - g) / (gMax - gMin || 1)) * 100;
  const bar = 60 / n;
  const topGap = gapKnown.length > 0 && gMax > 0 ? gaps.indexOf(gMax) : -1;
  const lowGap = gapKnown.length > 0 && gMin < 0 ? gaps.indexOf(gMin) : -1;
  const fmt = (v: number) => (v / 1e6).toLocaleString('id-ID', { maximumFractionDigits: 1 });
  const lastX = x(n - 1);
  const dayNo = (label: string) => Number(label.split(' ')[0]);
  const wide = labels.flatMap((label, i) => ([1, 5, 10, 15, 20, 25, 30].includes(dayNo(label)) && n - 1 - i > 1) || i === n - 1 ? [i] : []);
  const phone = [...new Set([0, Math.floor((n - 1) / 2), n - 1])];
  const tick = (i: number, only: string) => (
    <span key={`${only}-${i}`} className={`type-caption absolute top-full mt-1 whitespace-nowrap text-ink ${only} ${x(i) >= 94 ? '-translate-x-full' : x(i) <= 6 ? '' : '-translate-x-1/2'}`} style={{ left: `${x(i)}%` }}>
      {labels[i]}
    </span>
  );
  // A bar's figure stands beside the bar, on the side with room, past the bar's end: above every other bar for the
  // largest gap, below every other bar for the smallest, so it never sits on a bar.
  const beside = (i: number, text: string, up: boolean, look: string) => {
    const right = x(i) <= 70;
    return (
      <span
        className={`type-label absolute whitespace-nowrap ${look}`}
        style={{ top: `${gy(up ? gMax : gMin)}%`, transform: up ? 'translateY(-100%)' : undefined, ...(right ? { left: `calc(${x(i)}% + ${bar / 2}% + 4px)` } : { right: `calc(${100 - x(i)}% + ${bar / 2}% + 4px)` }) }}
      >
        {text}
      </span>
    );
  };
  return (
    <div aria-hidden="true" className="relative mt-10 mr-3 mb-6 ml-10 @min-[48rem]:mb-6">
      <div className="relative h-48">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" focusable="false" className="absolute inset-0 size-full overflow-visible">
          {gridAt.map((v) => (
            <path key={v} d={`M0 ${y(v)} H100`} className="stroke-rule" vectorEffect="non-scaling-stroke" />
          ))}
          {target === null ? null : <path d={`M0 ${y(target)} H100`} className="stroke-compare" strokeWidth="2" strokeDasharray="6 4" vectorEffect="non-scaling-stroke" />}
          <path d={line(solid)} fill="none" className="stroke-data" strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          {dotted ? <path d={line(dotted)} fill="none" className="stroke-data" strokeWidth="2" strokeDasharray="2 3" vectorEffect="non-scaling-stroke" /> : null}
        </svg>
        <span className="type-caption absolute -top-9 -left-10 text-label">Rp jt</span>
        {gridAt.map((v) => (
          <span key={v} className="type-caption absolute -left-10 -translate-y-1/2 text-label" style={{ top: `${y(v)}%` }}>
            {fmt(v)}
          </span>
        ))}
        {target === null ? null : (
          <span className="type-label absolute left-1 hidden -translate-y-full text-ink @min-[48rem]:block" style={{ top: `${y(target)}%` }}>
            {targetLabel}
          </span>
        )}
        {partialLast && values[n - 1] !== null ? (
          <>
            <span className="absolute size-2.5 -translate-1/2 rounded-full border-2 border-data bg-paper" style={{ left: `${lastX}%`, top: `${y(values[n - 1] as number)}%` }} />
            <span className="type-label absolute right-0 hidden translate-y-3 text-right text-attention-text @min-[48rem]:block" style={{ top: `${y(values[n - 1] as number)}%` }}>
              {partialLabel}
            </span>
          </>
        ) : null}
      </div>
      {gapKnown.length > 0 ? (
        <div className="relative mt-10 hidden pb-5 @min-[48rem]:block">
          <span className="type-caption absolute -top-9 -left-10 whitespace-nowrap text-label">selisih Rp jt</span>
          <div className="relative h-16">
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" focusable="false" className="absolute inset-0 size-full overflow-visible">
              <path d={`M0 ${gy(0)} H100`} className="stroke-ink" vectorEffect="non-scaling-stroke" />
              {gaps.map((g, i) =>
                g === null ? null : (
                  <rect key={i} x={x(i) - bar / 2} width={bar} y={Math.min(gy(0), gy(g))} height={Math.abs(gy(g) - gy(0))} className={`${g < 0 ? 'fill-attention-fill' : 'fill-data'} ${partialLast && i === n - 1 ? 'opacity-50' : ''}`} />
                ),
              )}
            </svg>
            {topGap >= 0 ? beside(topGap, gapLabel(gMax), true, 'text-data') : null}
            {lowGap >= 0 ? beside(lowGap, gapLabel(gMin), false, 'text-attention-text') : null}
          </div>
        </div>
      ) : null}
      {wide.map((i) => tick(i, 'hidden @min-[48rem]:block'))}
      {phone.map((i) => tick(i, '@min-[48rem]:hidden'))}
      {marks.map((m, i) => (
        <span key={`${m.at}-${i}`} className="absolute top-0 bottom-0 border-l border-dashed border-annot" style={{ left: `${x(m.at)}%` }}>
          <span className="type-caption absolute -top-7 hidden whitespace-nowrap text-ink @min-[48rem]:block" style={x(m.at) > 60 ? { right: 0, paddingRight: 4 } : { left: 0, paddingLeft: 4 }}>
            {m.text}
          </span>
          <span className="type-caption absolute -top-6 flex size-5 -translate-x-1/2 items-center justify-center rounded-pill bg-ink text-paper @min-[48rem]:hidden">{i + 1}</span>
        </span>
      ))}
    </div>
  );
}
