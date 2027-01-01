import { type CSSProperties, type KeyboardEvent, useId, useRef, useState } from "react";
import type { Chart } from "../../cards/contract";
import { type Bar, type Bars, barsOf, type Part, type Row } from "./bars";
import { Legend } from "./Key";
import { Words } from "./LineChart";
import { levelsOf, valueAt } from "./plot";
import { format, labelOf, levelText, shortUnit, stackNames, tint, widthOf } from "./scale";
import { useFrame } from "./use-frame";

/** A row per x, its bars growing both ways from zero; one row alone is a meter. A row tapped, or stepped to with the arrows, stands out. */
export function BarChart({ chart }: { chart: Chart }) {
  const bars = barsOf(chart);
  const [on, setOn] = useState<number | null>(null);
  const id = useId();
  const amount = (value: number | null) => format(value, shortUnit(chart), bars.digits);
  const label = labelOf({ ...chart, label: chart.label ?? (bars.meter ? chart.x[0] : undefined) });
  const levels = levelsOf(chart);
  const list = { role: "listbox", tabIndex: 0, "aria-activedescendant": on === null ? undefined : `${id}-${on}`, onBlur: () => setOn(null), onKeyDown: (event: KeyboardEvent) => onKey(event, on, bars.rows.length, setOn) };

  return (
    <>
      <Reading chart={chart} bars={bars} label={label} on={on} amount={amount} />
      <div className="ui-bars" data-meter={bars.meter} data-signed={bars.low < 0} data-chosen={on !== null} aria-label={label || "Chart"} {...(bars.meter ? { role: "img", "aria-label": spoken(chart, bars, 0) } : list)}>
        {bars.rows.map((each, index) => (
          <BarRow key={index} id={`${id}-${index}`} row={each} bars={bars} at={index} on={index === on} spoken={spoken(chart, bars, index)} amount={amount} onPick={() => setOn(index === on ? null : index)} />
        ))}
        {levels.length > 0 || bars.low < 0 ? <Rules chart={chart} bars={bars} /> : null}
      </div>
      {bars.meter || chart.series.length > 1 ? <Legend chart={chart} amounts={bars.meter ? chart.series.map((series) => amount(valueAt(series, 0))) : undefined} /> : null}
    </>
  );
}

type ReadingProps = { chart: Chart; bars: Bars; label: string; on: number | null; amount: (value: number | null) => string };

/** What is over the bars: the parts of the chosen row, or the chart's label. A bar that says its own number needs no reading; one that stacks several does. */
function Reading({ chart, bars, label, on, amount }: ReadingProps) {
  const row = on === null ? undefined : bars.rows[on];

  if (bars.stacked && row) return <Words words={[row.label, ...chart.series.map((series) => `${series.name} ${amount(valueAt(series, on ?? 0))}`)]} />;

  return label || bars.stacked ? <div className="ui-reading">{label}</div> : null;
}

function onKey(event: KeyboardEvent, on: number | null, count: number, choose: (to: number | null) => void): void {
  if (event.key === "Escape" && on !== null) choose(null);
  else if (event.key === "ArrowDown") choose(Math.min(count - 1, (on ?? -1) + 1));
  else if (event.key === "ArrowUp") choose(Math.max(0, (on ?? count) - 1));
  else return;
  event.preventDefault();
}

/** A row as a screen reader says it. */
function spoken(chart: Chart, { rows, digits }: Bars, at: number): string {
  const values = chart.series.map((series) => `${chart.series.length > 1 ? `${series.name} ` : ""}${format(valueAt(series, at), chart.unit, digits)}`);
  const note = rows[at]?.note;

  return [chart.x[at], ...values, ...(note ? [note] : [])].join(", ");
}

/** Where a value falls between the chart's low and high. */
const along = ({ low, high }: Bars, value: number) => `${((value - low) / (high - low)) * 100}%`;

type RowProps = { id: string; row: Row; bars: Bars; at: number; on: boolean; spoken: string; amount: (value: number | null) => string; onPick: () => void };

function BarRow({ id, row, bars, at, on, spoken, amount, onPick }: RowProps) {
  // The first row is the levels' names.
  const style = { gridRow: at + 2 };

  if (bars.meter) {
    return (
      <div className="ui-bar-row" style={style}>
        <Track bar={row.bars[0]} bars={bars} />
      </div>
    );
  }

  return (
    <div id={id} className="ui-bar-row" style={style} role="option" aria-selected={on} aria-label={spoken} onClick={onPick}>
      <span className="ui-bar-x" style={{ gridRow: `1 / span ${row.bars.length}` }}>
        <span>{row.label}</span>
        {row.note ? <small>{row.note}</small> : null}
      </span>
      {row.bars.map((bar, index) => (
        <Track key={index} bar={bar} bars={bars} />
      ))}
      {row.bars.map((bar, index) => (
        <b key={index} style={{ gridRow: index + 1 }}>
          {bar.total === null ? "—" : amount(bar.total)}
        </b>
      ))}
    </div>
  );
}

/** One bar on its track; a dotted line where every value is missing. */
function Track({ bar, bars }: { bar: Bar | undefined; bars: Bars }) {
  if (bar === undefined || bar.total === null) return <span className="ui-bar-track" data-missing="true" />;
  const zero = along(bars, 0);

  return (
    <span className="ui-bar-track">
      <Side side="up" parts={bar.up} bars={bars} style={{ left: zero }} />
      <Side side="down" parts={bar.down} bars={bars} style={{ right: `calc(100% - ${zero})` }} />
    </span>
  );
}

function Side({ side, parts, bars, style }: { side: "up" | "down"; parts: readonly Part[]; bars: Bars; style: CSSProperties }) {
  if (parts.length === 0) return null;
  const size = parts.reduce((sum, { value }) => sum + Math.abs(value), 0);

  return (
    <span className="ui-bar-side" data-side={side} style={{ ...style, width: `${(size / (bars.high - bars.low)) * 100}%` }}>
      {parts.map(({ series, value }) => (
        <i key={series} style={{ flexGrow: Math.abs(value) / size, opacity: tint(series, bars.count) }} />
      ))}
    </span>
  );
}

/** What the bars are read against: a dotted rule per level with its name and amount over them, and the line at zero when some fall under it. */
function Rules({ chart, bars }: { chart: Chart; bars: Bars }) {
  const ref = useRef<HTMLDivElement>(null);
  const { width, scale } = useFrame(ref);

  const levels = levelsOf(chart)
    .map(({ label, y }) => {
      const text = levelText({ label, y }, shortUnit(chart), bars.digits, width, scale);
      const wide = widthOf(text, scale);
      const x = ((y - bars.low) / (bars.high - bars.low)) * width;

      return { text, x, left: Math.max(0, Math.min(width - wide, x > width / 2 ? x - wide : x)), wide };
    })
    .toSorted((a, b) => a.left - b.left);

  const names = stackNames(levels.map(({ left, wide }) => [left, left + wide]));
  const row = 16 * scale;
  const room = names.length === 0 ? 0 : (Math.max(...names.map((name) => name.row)) + 1) * row + 2;

  return (
    <>
      <div className="ui-bar-room" style={{ height: room }} />
      <div ref={ref} className="ui-rules" style={{ gridRow: `1 / span ${bars.rows.length + 1}` }} aria-hidden="true">
        {bars.low < 0 ? <u data-zero="true" style={{ left: along(bars, 0), top: room }} /> : null}
        {levels.map(({ text, x, left }, index) => {
          const top = (names[index]?.row ?? 0) * row;
          const end = x > width / 2;

          return (
            <div key={index}>
              <u style={{ left: x, top: top + row }} />
              <em style={end ? { right: Math.max(0, width - Math.max(x, left)), top } : { left, top }}>{text}</em>
            </div>
          );
        })}
      </div>
    </>
  );
}
