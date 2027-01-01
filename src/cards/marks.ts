import type { ShownBlock, UiCard } from "./contract";

/** Where a card's marks and stats sit on its charts: each names an x label, and these find it. */

export type Chart = Extract<ShownBlock, { type: "chart" }>;

export type Stat = Extract<ShownBlock, { type: "stats" }>["items"][number];

/** A place on x: from one label to another, or the same one twice for a moment. */
export type Stretch = { readonly from: number; readonly to: number };

type Named = { readonly at?: string; readonly to?: string };

const plain = (label: string) => label.trim().toLowerCase();

const find = (x: readonly string[], label: string, start = 0) => x.findIndex((each, index) => index >= start && plain(each) === plain(label));

/** Where `at` and `to` fall on x; null when either is not one of its labels. Of a label x has twice, `to` takes the next one after `at`. */
export function stretchOf(x: readonly string[], { to, at = to }: Named): Stretch | null {
  const from = at === undefined ? -1 : find(x, at);

  if (from === -1) return null;

  if (to === undefined) return { from, to: from };
  const after = find(x, to, from);
  const end = after === -1 ? find(x, to) : after;

  return end === -1 ? null : { from: Math.min(from, end), to: Math.max(from, end) };
}

/** Every block a card only shows, those in its tabs and columns too. */
export function shownIn(blocks: UiCard["blocks"]): ShownBlock[] {
  return blocks.flatMap((block): ShownBlock[] => {
    switch (block.type) {
      case "tabs":
        return block.tabs.flatMap((tab) => shownIn(tab.blocks));
      case "columns":
        return block.columns.flatMap(shownIn);
      case "choice":
      case "input":
      case "buttons":
      case "page":
      case "routine":
        return [];
      default:
        return [block];
    }
  });
}

export const isChart = (block: ShownBlock): block is Chart => block.type === "chart";

const named = ({ at, to }: Named) => [at, to].filter((label) => label !== undefined);

/** The labels `place` points at that x lacks. */
const missing = (x: readonly string[], place: Named) => named(place).filter((label) => find(x, label) === -1);

/** The first labels a card points at that are not there, with those that are; null when every one is found. */
export function unmatched(blocks: UiCard["blocks"]): { readonly labels: string[]; readonly x: readonly string[] } | null {
  const shown = shownIn(blocks);
  const charts = shown.filter(isChart);

  for (const { x, marks = [] } of charts) {
    const labels = marks.flatMap((mark) => missing(x, mark));

    if (labels.length > 0) return { labels: [...new Set(labels)], x };
  }

  const stats = shown.flatMap((block) => (block.type === "stats" ? block.items : []));
  const lost = stats.filter((stat) => named(stat).length > 0 && !charts.some(({ x }) => stretchOf(x, stat) !== null));

  if (lost.length === 0) return null;
  const [first] = charts;
  const x = first?.x ?? [];
  const labels = lost.flatMap((stat) => missing(x, stat));

  return { labels: [...new Set(labels)], x };
}

/** A chart with no series and no mark on its x, or a mark that says neither where nor how high. */
export const drawsNothing = ({ series, marks = [] }: Chart) => marks.some((mark) => named(mark).length === 0 && mark.y === undefined) || (series.length === 0 && !marks.some((mark) => named(mark).length > 0));
