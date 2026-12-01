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
export function Sparkline({ points }: { points: number[] }) {
  // No points: nothing to draw (Math.min of nothing is Infinity, and the path would be NaN).
  if (points.length === 0) return null;
  const lo = Math.min(...points);
  const hi = Math.max(...points);
  // A flat week sits in the middle rather than on the floor.
  const scaled = scale(points, 72, 24, hi === lo ? lo - 1 : lo, hi === lo ? hi + 1 : hi, 3);
  const last = scaled.at(-1);
  return (
    <svg viewBox="0 0 72 24" aria-hidden="true" focusable="false" className="h-6 w-18 shrink-0">
      <path d={path(scaled)} fill="none" className="stroke-data" strokeWidth="1.5" strokeLinejoin="round" />
      {last ? <circle cx={last.x} cy={last.y} r="2.5" className="fill-data" /> : null}
    </svg>
  );
}

/** Bar = actual, upright line = target, ground = the range up to `max`. */
export function Bullet({ value, target, max }: { value: number; target: number; max: number }) {
  return (
    <div aria-hidden="true" className="relative h-5 bg-range">
      <div className="absolute inset-y-1.5 left-0 bg-data" style={{ width: pct((value / max) * 100) }} />
      <div className="absolute -inset-y-0.5 w-0.5 -translate-x-1/2 bg-ink" style={{ left: pct((target / max) * 100) }} />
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
  const at = (v: number) => `calc((100% - 3.5rem) * ${v / top})`;
  return (
    <div className="@container">
      <ol className="flex flex-col gap-3">
        {items.map((item) => (
          <li key={item.name} className="grid gap-1 @min-[30rem]:grid-cols-[minmax(0,14rem)_1fr] @min-[30rem]:gap-4">
            <span className="type-label text-ink">{item.name}</span>
            <span>
              <span className="relative flex items-center gap-2 py-1">
                <span
                  aria-hidden="true"
                  className={`h-4 ${league && !item.current ? 'bg-band' : 'bg-data'}`}
                  style={{ width: at(item.value) }}
                />
                <span className="type-label text-ink">{item.label}</span>
                <span aria-hidden="true" className="absolute inset-y-0 border-l-2 border-dashed border-ink" style={{ left: at(100) }} />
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
    <div>
      <div className="relative">
        <span aria-hidden="true" className="absolute inset-y-0 left-1/2 border-l border-ink" />
        <ul className="flex flex-col gap-2">
          {items.map((item) => {
            const v = item.value;
            const width = v === null ? '0%' : pct((Math.abs(v) / top) * 100);
            return (
              <li key={item.name}>
                <span className="type-label block text-ink">{item.name}</span>
                {v === null ? (
                  <span className="type-caption block text-attention-text">{item.label}</span>
                ) : (
                  <span className="grid grid-cols-2 items-center">
                    <span className="flex justify-end">
                      {v < 0 ? (
                        <span aria-hidden="true" className="h-3 bg-attention-fill" style={{ width }} />
                      ) : (
                        <span className="type-label pr-1 text-data">{item.label}</span>
                      )}
                    </span>
                    <span className="flex">
                      {v < 0 ? (
                        <span className="type-label pl-1 text-attention-text">{item.label}</span>
                      ) : (
                        <span aria-hidden="true" className="h-3 bg-data" style={{ width }} />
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
        target
      </p>
    </div>
  );
}

export type Multiple = { name: string; points: (number | null)[]; last: string; below?: boolean };

/** One small chart per depot on one shared scale, with the 90 to 110% target band. */
export function SmallMultiples({ items, lo = 30, hi = 130 }: { items: Multiple[]; lo?: number; hi?: number }) {
  const y = (v: number) => 40 - ((v - lo) / (hi - lo)) * 40;
  return (
    <div className="grid grid-cols-2 gap-4">
      {items.map((item) => {
        const scaled = scale(item.points, 120, 40, lo, hi);
        const last = scaled.at(-1);
        return (
          <div key={item.name}>
            <p className="type-label text-ink">{item.name}</p>
            <svg viewBox="0 0 120 40" aria-hidden="true" focusable="false" className="my-1 h-10 w-full" preserveAspectRatio="none">
              <rect x="0" y={y(110)} width="120" height={y(90) - y(110)} className="fill-band" />
              <path d={`M0 ${y(100)} H120`} className="stroke-compare" strokeDasharray="2 2" vectorEffect="non-scaling-stroke" />
              <path d={path(scaled)} fill="none" className="stroke-data" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
              {last ? <circle cx={last.x - 1.5} cy={last.y} r="1.5" className="fill-data" /> : null}
            </svg>
            <p className={`type-caption ${item.below ? 'text-attention-text' : 'text-ink'}`}>{item.last}</p>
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
  return (
    <div
      role="img"
      aria-label={`${lo} s.d. ${hi} ${unit} per jam; paling ramai ${peak}, ${hi} ${unit}`}
      className="grid gap-px"
      style={{ gridTemplateColumns: `2.25rem repeat(${hours.length}, minmax(0, 1fr))` }}
    >
      <span />
      {hours.map((hour, i) => (
        <span key={hour} className="type-caption overflow-visible whitespace-nowrap text-label">
          {i % 3 === 0 ? hour : ''}
        </span>
      ))}
      {days.map((day, d) => (
        <div key={day} className="contents">
          <span className="type-caption text-label">{day}</span>
          {hours.map((hour, h) => (
            <span key={hour} className={`h-4 ${SEQ[level(values[d]?.[h] ?? lo)]}`} />
          ))}
        </div>
      ))}
    </div>
  );
}

/**
 * A daily series as percent of target over the 90 to 110% band, with one dated marker (such as
 * the start of a quality hold) and the last value spelled out.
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
  points: number[];
  /** Dates under the axis, by index. */
  ticks: { at: number; label: string }[];
  marker: { at: number; label: string };
  last: string;
}) {
  const lo = Math.min(40, ...points) - 5;
  const hi = Math.max(115, ...points) + 5;
  const y = (v: number) => ((hi - v) / (hi - lo)) * 100;
  // One point sits on the left edge instead of dividing by zero.
  const x = (i: number) => (points.length > 1 ? (i / (points.length - 1)) * 100 : 0);
  const end = points.length - 1;
  return (
    <div aria-hidden="true" className="relative mt-8 mb-6 ml-10 h-44">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" focusable="false" className="absolute inset-0 size-full overflow-visible">
        <rect x="0" y={y(110)} width="100" height={y(90) - y(110)} className="fill-band" />
        <path d={`M0 ${y(50)} H100`} className="stroke-rule" vectorEffect="non-scaling-stroke" />
        <path
          d={`M${x(marker.at)} -12 V100`}
          className="stroke-annot"
          strokeDasharray="3 3"
          vectorEffect="non-scaling-stroke"
        />
        <path d={path(points.map((v, i) => ({ x: x(i), y: y(v) })))} fill="none" className="stroke-data" strokeWidth="2" vectorEffect="non-scaling-stroke" />
      </svg>
      <span className="absolute size-2.5 -translate-1/2 rounded-full bg-data" style={{ left: '100%', top: `${y(points[end] ?? 0)}%` }} />
      <span className="type-caption absolute right-0 -translate-y-full text-accent" style={{ top: `${y(110)}%` }}>
        pita target 90 s.d. 110%
      </span>
      <span className="type-kicker absolute -translate-x-full pr-2 whitespace-nowrap text-ink" style={{ left: `${x(marker.at)}%`, top: '-2rem' }}>
        {marker.label}
      </span>
      <span className="type-label absolute right-1 translate-y-2 text-attention-text" style={{ top: `${y(points[end] ?? 0)}%` }}>
        {last}
      </span>
      {[100, 50].map((v) => (
        <span key={v} className="type-caption absolute -left-10 -translate-y-1/2 text-label" style={{ top: `${y(v)}%` }}>
          {v}%
        </span>
      ))}
      {ticks.map((t) => (
        <span key={t.label} className="type-caption absolute top-full mt-1 -translate-x-1/2 whitespace-nowrap text-label" style={{ left: `${x(t.at)}%` }}>
          {t.label}
        </span>
      ))}
    </div>
  );
}
