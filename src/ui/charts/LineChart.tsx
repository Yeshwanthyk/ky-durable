import { type KeyboardEvent, type PointerEvent, type RefObject, useContext, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Chart, Stretch } from "../../cards/contract";
import { spring } from "../desk/motion";
import { Legend } from "./Key";
import { CardLinks, rangeOf, rangeText, type Tied, tiedTo } from "./links";
import { levelsOf, needsLegend, type Plot, plotOf, valueAt } from "./plot";
import { format, labelOf } from "./scale";
import { useFrame } from "./use-frame";

/** A curve with its axis, a ribbon, or a strip (plot.ts); a pointer, a finger or the arrows read it, and a stat lights its stretch. */
export function LineChart({ chart }: { chart: Chart }) {
  const plotRef = useRef<HTMLDivElement>(null);
  const frame = useFrame(plotRef);
  const links = useContext(CardLinks);
  const tied = tiedTo(chart, links.stats);
  const linked = tied.length > 0;
  const plot = useMemo(() => plotOf(chart, frame, linked), [chart, frame, linked]);
  const [at, setAt] = useState<number | null>(null);
  const key = links.hot ?? links.pinned;
  const lit = tied.find((each) => each.key === key);

  const go = (to: number | null) => {
    const next = to === null ? null : Math.max(0, Math.min(chart.x.length - 1, to));
    setAt(next);
    links.read(next === null ? null : (tied.find(({ stretch }) => next >= stretch.from && next <= stretch.to)?.key ?? null));
  };

  const read = <Reading chart={chart} plot={plot} at={at} lit={lit} />;
  const aside = plot.form === "aside";

  return (
    <>
      {aside ? null : read}
      <div
        ref={plotRef}
        className="ui-plot"
        tabIndex={0}
        role="slider"
        aria-label={(labelOf(chart) || chart.series[0]?.name) ?? "Timeline"}
        aria-valuemin={0}
        aria-valuemax={chart.x.length - 1}
        aria-valuenow={at ?? 0}
        aria-valuetext={at === null ? summaryOf(chart, plot) : readingOf(chart, plot, at).join(", ")}
        onKeyDown={(event) => onKey(event, at, chart.x.length, go)}
        onBlur={() => go(null)}
        {...pointers(plot, chart.x.length, go)}
      >
        <Drawing chart={chart} plot={plot} width={frame.width} at={at} tied={tied} lit={lit} />
      </div>
      {aside ? read : null}
      {needsLegend(chart) ? <Legend chart={chart} /> : null}
    </>
  );
}

/** A mouse reads as it passes; a finger reads where it taps or drags, and the reading stays. */
function pointers({ x0, x1 }: Plot, count: number, go: (to: number | null) => void) {
  const indexAt = (event: PointerEvent<HTMLElement>) => {
    const along = (event.clientX - event.currentTarget.getBoundingClientRect().left - x0) / Math.max(1, x1 - x0);

    return Math.round(along * (count - 1));
  };

  return {
    onPointerDown: (event: PointerEvent<HTMLElement>) => go(indexAt(event)),
    onPointerMove: (event: PointerEvent<HTMLElement>) => (event.pointerType === "mouse" || event.buttons > 0 ? go(indexAt(event)) : undefined),
    onPointerLeave: (event: PointerEvent<HTMLElement>) => (event.pointerType === "mouse" ? go(null) : undefined)
  };
}

/** Where a key takes the reading, from x `at` of `count`. */
const KEYS = new Map<string, (at: number | null, count: number) => number | null>([
  ["ArrowLeft", (at, count) => (at ?? count) - 1],
  ["ArrowDown", (at, count) => (at ?? count) - 1],
  ["ArrowRight", (at) => (at ?? -1) + 1],
  ["ArrowUp", (at) => (at ?? -1) + 1],
  ["Home", () => 0],
  ["End", (_, count) => count - 1],
  ["Escape", () => null]
]);

function onKey(event: KeyboardEvent, at: number | null, count: number, go: (to: number | null) => void): void {
  const to = KEYS.get(event.key);

  // Escape with nothing read is for whatever is around the chart.
  if (to === undefined || (event.key === "Escape" && at === null)) return;
  event.preventDefault();
  go(to(at, count));
}

/** What the chart says at one x: each series there, and what holds. */
function readingOf(chart: Chart, plot: Plot, at: number): string[] {
  const values = chart.series.map((series, index) => `${index > 0 ? `${series.name} ` : ""}${format(valueAt(series, at), chart.unit, plot.digits)}`);
  const here = plot.spans.filter(({ from, to }) => at >= from && at <= to).map(({ label }) => label);

  return [chart.x[at] ?? "", ...values, ...(plot.form === "strip" && here.length === 0 ? ["Nothing"] : here)];
}

/** What a screen reader hears before the chart is read: its span, each series' ends, its levels and its marks. */
function summaryOf(chart: Chart, plot: Plot): string {
  const last = chart.x.length - 1;
  const amount = (value: number | null) => format(value, chart.unit, plot.digits);
  const ends = (of: (index: number) => string) => (last > 0 ? `${of(0)} to ${of(last)}` : of(0));
  const series = chart.series.map((each) => `${each.name} ${ends((index) => amount(valueAt(each, index)))}`);
  const levels = levelsOf(chart).map(({ label, y }) => `${label} ${amount(y)}`);
  const marks = plot.spans.map(({ label, from, to }) => `${label} ${rangeText(chart.x[from] ?? "", chart.x[to] ?? "")}`);

  return [ends((index) => chart.x[index] ?? ""), ...series, ...levels, ...marks].join(", ");
}

const litWords = (lit: Tied | undefined): string[] => (lit ? [lit.stat.label, rangeOf(lit) ?? []].flat() : []);

/** What a ribbon is of: its one line's name stands in for a label, and a legend names several. */
const ribbonLabel = (chart: Chart) => labelOf(chart) || (needsLegend(chart) ? "" : chart.series[0]?.name);

/** The line over the plot: the chart's label, the lit stat's stretch, or the reading. A ribbon's sits under it and names its ends. */
function Reading({ chart, plot, at, lit }: { chart: Chart; plot: Plot; at: number | null; lit: Tied | undefined }) {
  const words = at === null ? litWords(lit) : readingOf(chart, plot, at);

  if (words.length > 0) return <Words words={words} />;

  if (plot.form !== "aside") return <div className="ui-reading">{labelOf(chart)}</div>;

  return (
    <div className="ui-reading" data-ends="true" aria-hidden="true">
      <span>{chart.x[0]}</span>
      <span>{ribbonLabel(chart)}</span>
      <span>{chart.x.length > 1 ? chart.x.at(-1) : ""}</span>
    </div>
  );
}

/** A reading: what it is of, then what it says. The chart itself says the same aloud. */
export function Words({ words: [first, ...rest] }: { words: readonly string[] }) {
  return (
    <div className="ui-reading" aria-hidden="true">
      <b>{first}</b>
      {rest.map((word, index) => (
        <span key={index}> · {word}</span>
      ))}
    </div>
  );
}

type DrawingProps = { chart: Chart; plot: Plot; width: number; at: number | null; tied: readonly Tied[]; lit: Tied | undefined };

function Drawing({ chart, plot, width, at, tied, lit }: DrawingProps) {
  const clip = useId();
  const column = useRef<SVGRectElement>(null);
  const cut = useRef<SVGRectElement>(null);
  const rise = plot.form === "full" ? 6 : 0;
  useLit(column, cut, plot, lit?.stretch);

  return (
    <svg viewBox={`0 0 ${width} ${plot.height}`} height={plot.height} aria-hidden="true">
      <rect ref={column} className="ui-lit" data-on={lit !== undefined} y={plot.top - rise} height={plot.base - plot.top + rise} rx={plot.form === "strip" ? 0 : 5} />
      {plot.form === "strip" ? <Lane plot={plot} width={width} /> : null}
      <Grid plot={plot} />
      <Spans plot={plot} />
      {/* The others first, so the hero sits on top. */}
      {plot.paths.map((path, index) => (index === 0 ? null : <path key={index} className="ui-series ui-fade" data-series={index} d={path} />))}
      {plot.paths[0] ? (
        <>
          <path className="ui-under" d={plot.paths[0]} />
          <path className="ui-series" data-series={0} pathLength={1} d={plot.paths[0]} />
        </>
      ) : null}
      <clipPath id={clip}>
        <rect ref={cut} y={0} height={plot.height} />
      </clipPath>
      {plot.paths[0] ? <path className="ui-series" data-series={0} data-thick="true" clipPath={`url(#${clip})`} d={plot.paths[0]} /> : null}
      {plot.rings.map(({ point: [x, y], hero }, index) => (
        <circle key={index} className="ui-ring" data-hero={hero} cx={x} cy={y} r={2.6} />
      ))}
      <Names plot={plot} />
      {plot.form === "aside" ? null : tied.map(({ key, stretch }) => <Window key={key} plot={plot} stretch={stretch} on={key === lit?.key} />)}
      {at === null ? null : <Cursor chart={chart} plot={plot} at={at} rise={rise} />}
    </svg>
  );
}

/** Puts the lit column, and the thicker line inside it, on a stretch: from one to another it glides and never overshoots. */
function useLit(column: RefObject<SVGRectElement | null>, cut: RefObject<SVGRectElement | null>, plot: Plot, stretch: Stretch | undefined): void {
  const now = useRef<{ plot: Plot; x: number; width: number } | null>(null);
  const from = stretch?.from;
  const to = stretch?.to;

  useLayoutEffect(() => {
    if (from === undefined || to === undefined) {
      now.current = null;
      cut.current?.setAttribute("width", "0");

      return;
    }

    const room = to > from ? 5 : 9;
    const x = (plot.xs[from] ?? 0) - room;
    const width = (plot.xs[to] ?? 0) + room - x;
    // It moves between two stretches of one drawing; a first one, or a new size, is just there.
    const before = now.current?.plot === plot ? now.current : { x, width };

    spring({
      on: plot,
      from: [before.x, before.width, 0],
      to: [x, width, 0],
      omega: 26,
      zeta: 1,
      near: 0.3,
      draw: ([left, wide]) => {
        now.current = { plot, x: left, width: wide };

        for (const rect of [column.current, cut.current]) {
          rect?.setAttribute("x", `${left}`);
          rect?.setAttribute("width", `${Math.max(0, wide)}`);
        }
      }
    });
  }, [column, cut, plot, from, to]);
}

/** A strip's ground: a band with a notch per x. */
function Lane({ plot, width }: { plot: Plot; width: number }) {
  return (
    <>
      <rect className="ui-lane" x={0} y={plot.top} width={width} height={plot.base - plot.top} rx={9} />
      {plot.xs.map((x, index) => (
        <line key={index} className="ui-zero" x1={x} x2={x} y1={plot.base - 5} y2={plot.base} />
      ))}
    </>
  );
}

function Grid({ plot }: { plot: Plot }) {
  return (
    <>
      {plot.ticks.map(({ y, text, zero }) => (
        <g key={text}>
          <line className={zero ? "ui-zero" : "ui-grid"} x1={plot.x0} x2={plot.x1} y1={y} y2={y} />
          <text x={plot.x0 - 8} y={y} dy="0.35em" textAnchor="end">
            {text}
          </text>
        </g>
      ))}
      {plot.levels.map((y, index) => (
        <line key={index} className="ui-level" x1={plot.x0} x2={plot.x1} y1={y} y2={y} />
      ))}
    </>
  );
}

/** What holds along x: a band over its stretch, dotted when it falls, or a dotted line at its moment. */
function Spans({ plot }: { plot: Plot }) {
  return plot.spans.map((span, index) => (
    <g key={index}>
      {span.x1 > span.x0 ? (
        <>
          <rect className="ui-tinted" x={span.x0} y={plot.top} width={span.x1 - span.x0} height={plot.base - plot.top} rx={3} />
          <g className="ui-stipple ui-fade">
            {span.dots.map((dot, at) => (
              <circle key={at} cx={dot.x} cy={dot.y} r={dot.r} opacity={dot.opacity} />
            ))}
          </g>
        </>
      ) : (
        <line className="ui-level" x1={span.x0} x2={span.x0} y1={plot.top} y2={plot.base} />
      )}
      {span.leader ? <line className="ui-zero" x1={span.leader[0]} x2={span.leader[0]} y1={span.leader[1]} y2={plot.top - 2} /> : null}
    </g>
  ));
}

function Names({ plot }: { plot: Plot }) {
  return (
    <>
      {plot.spans.map(({ name }, index) => (
        <text key={index} className="ui-name" x={name.x} y={name.y} textAnchor={name.anchor}>
          {name.text}
        </text>
      ))}
      {plot.names.map(({ x, y, anchor, text, hero }, index) => (
        <text key={index} className="ui-name" data-hero={hero} x={x} y={y} textAnchor={anchor}>
          {text}
        </text>
      ))}
      {plot.below.map(({ x, y, anchor, text }, index) => (
        <text key={index} x={x} y={y} textAnchor={anchor}>
          {text}
        </text>
      ))}
    </>
  );
}

/** A linked stat's stretch, as the same small bar the stat wears. */
function Window({ plot, stretch, on }: { plot: Plot; stretch: Stretch; on: boolean }) {
  const x0 = plot.xs[stretch.from] ?? 0;
  const x1 = plot.xs[stretch.to] ?? x0;

  return x1 > x0 ? <rect className="ui-window" data-on={on} x={x0 + 1.5} y={plot.base + 4} width={Math.max(1, x1 - x0 - 3)} height={3} rx={1.5} /> : <circle className="ui-window" data-on={on} cx={x0} cy={plot.base + 5.5} r={2.5} />;
}

function Cursor({ chart, plot, at, rise }: { chart: Chart; plot: Plot; at: number; rise: number }) {
  const x = plot.xs[at] ?? 0;

  return (
    <g className="ui-cursor">
      <line x1={x} x2={x} y1={plot.top - rise} y2={plot.base} />
      {chart.series.map((_, index) => {
        const point = plot.points[index]?.[at];

        return point ? <circle key={index} data-hero={index === 0} cx={x} cy={point[1]} r={4.5} /> : null;
      })}
    </g>
  );
}
