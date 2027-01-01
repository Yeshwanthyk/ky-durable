import { type Chart, stretchOf } from "../../cards/contract";
import { levelsOf, valueAt } from "./plot";

/** What a bar chart draws from its numbers: a row per x, each with a bar per series or one that stacks them, both ways from zero. */

export type Part = { readonly series: number; readonly value: number };

/** One bar: its parts right of zero and left of it, and what it comes to; null when every value is missing. */
export type Bar = { readonly up: readonly Part[]; readonly down: readonly Part[]; readonly total: number | null };

export type Row = { readonly label: string; readonly note: string; readonly bars: readonly Bar[] };

export type Bars = {
  readonly rows: readonly Row[];
  readonly low: number;
  readonly high: number;
  /** One row with one bar: a meter, drawn taller with its amounts under it. */
  readonly meter: boolean;
  readonly stacked: boolean;
  /** How many series it has. */
  readonly count: number;
  readonly digits: number;
};

/** What parts come to: 0 when they cancel out, whatever noise adding them left. */
function sum(parts: readonly Part[]): number {
  const total = parts.reduce((so, { value }) => so + value, 0);

  return parts.some(({ value }) => Math.abs(value) * 1e-12 > Math.abs(total)) ? 0 : total;
}

function barOf(chart: Chart, which: readonly number[], index: number): Bar {
  const parts = which.flatMap((series) => {
    const value = valueAt(chart.series[series], index);

    return value === null ? [] : [{ series, value }];
  });

  return { up: parts.filter(({ value }) => value > 0), down: parts.filter(({ value }) => value < 0), total: parts.length === 0 ? null : sum(parts) };
}

/** What the marks on x say about one row. */
const noteAt = (chart: Chart, index: number) =>
  (chart.marks ?? [])
    .filter((mark) => {
      const stretch = stretchOf(chart.x, mark);

      return stretch !== null && index >= stretch.from && index <= stretch.to;
    })
    .map(({ label }) => label)
    .join(", ");

export function barsOf(chart: Chart): Bars {
  const stacked = chart.stacked === true && chart.series.length > 1;
  const all = chart.series.map((_, index) => index);
  const groups = stacked ? [all] : all.map((index) => [index]);
  const rows = chart.x.map((label, index) => ({ label, note: noteAt(chart, index), bars: groups.map((which) => barOf(chart, which, index)) }));
  const bars = rows.flatMap((row) => row.bars);
  const levels = levelsOf(chart).map(({ y }) => y);
  const low = Math.min(0, ...bars.map(({ down }) => sum(down)), ...levels);
  const high = Math.max(0, ...bars.map(({ up }) => sum(up)), ...levels);
  const most = Math.max(high, -low);

  return { rows, low, high: high === low ? 1 : high, meter: rows.length === 1 && groups.length === 1, stacked, count: chart.series.length, digits: most > 0 ? Math.min(20, Math.max(1, 1 - Math.floor(Math.log10(most)))) : 1 };
}
