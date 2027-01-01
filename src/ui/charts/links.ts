import { createContext } from "react";
import { type Chart, type Stat, type Stretch, stretchOf } from "../../cards/contract";

/** What ties a card's stats to its charts: the stat tapped stays lit, and the one a chart is being read in lights while it is. */
export type Links = {
  readonly charts: readonly Chart[];
  readonly stats: readonly Stat[];
  readonly pinned: string | null;
  readonly hot: string | null;
  readonly press: (key: string) => void;
  readonly read: (key: string | null) => void;
};

const nothing = () => undefined;

export const CardLinks = createContext<Links>({ charts: [], stats: [], pinned: null, hot: null, press: nothing, read: nothing });

/** A stat by what it says, since a card kept current is a new object each time it draws. */
export const keyOf = ({ label, at, to }: Stat) => JSON.stringify([label, at, to]);

/** A bar per x has no stretch to light. */
const hasCurve = (chart: Chart) => chart.kind === "line" || chart.series.length === 0;

export type Tied = { readonly key: string; readonly stat: Stat; readonly chart: Chart; readonly stretch: Stretch };

/** The stats about a stretch of this chart. */
export const tiedTo = (chart: Chart, stats: readonly Stat[]): Tied[] =>
  stats.flatMap((stat) => {
    const stretch = hasCurve(chart) ? stretchOf(chart.x, stat) : null;

    return stretch === null ? [] : [{ key: keyOf(stat), stat, chart, stretch }];
  });

/** "7am–9am", or the one label. */
export const rangeText = (from: string, to: string) => (from === to ? from : `${from}–${to}`);

const words = (text: string) => ` ${text.toLowerCase().split(/[^\p{L}\p{N}:.]+/u).join(" ").trim()} `;

/** The stretch a stat is about, unless its own words already say it. */
export function rangeOf({ stat: { label, detail = "", at, to }, chart, stretch }: Tied): string | null {
  const said = words(`${label} ${detail}`);

  return [at, to].every((each) => each === undefined || said.includes(words(each))) ? null : rangeText(chart.x[stretch.from] ?? "", chart.x[stretch.to] ?? "");
}
