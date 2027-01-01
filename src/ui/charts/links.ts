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

export type Tied = { readonly key: string; readonly stat: Stat; readonly stretch: Stretch };

/** The stats about a stretch of this chart. */
export const tiedTo = (chart: Chart, stats: readonly Stat[]): Tied[] =>
  stats.flatMap((stat) => {
    const stretch = hasCurve(chart) ? stretchOf(chart.x, stat) : null;

    return stretch === null ? [] : [{ key: keyOf(stat), stat, stretch }];
  });

/** "7am–9am", or the one label. */
export const rangeText = ({ at, to }: Stat) => (at === undefined || to === undefined || at === to ? (at ?? to ?? "") : `${at}–${to}`);
