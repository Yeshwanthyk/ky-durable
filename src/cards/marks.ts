import type { ShownBlock, UiCard } from "./contract";

/** Where a card's marks and stats sit on its charts: each names an x label, and these find it. */

export type Chart = Extract<ShownBlock, { type: "chart" }>;

export type Stat = Extract<ShownBlock, { type: "stats" }>["items"][number];

/** A place on x: from one label to another, or the same one twice for a moment. */
export type Stretch = { readonly from: number; readonly to: number };

type Named = { readonly at?: string; readonly to?: string; readonly y?: number };

const plain = (label: string) => label.trim().toLowerCase();

const find = (x: readonly string[], label: string, start = 0) => x.findIndex((each, index) => index >= start && plain(each) === plain(label));

/** The x labels a mark or a stat names: none for a level, which is a height and nowhere on x, and an empty one is none. */
const named = ({ at, to, y }: Named) => (y === undefined ? [at, to].flatMap((label) => (label === undefined || plain(label) === "" ? [] : [label])) : []);

/** Where those fall on x, the same place twice for a lone one; null for none, one x lacks, or a stretch that runs backwards. */
export function stretchOf(x: readonly string[], place: Named): Stretch | null {
  const [at, to = at] = named(place);

  if (at === undefined || to === undefined) return null;
  const from = find(x, at);
  const end = find(x, to, from);

  return from === -1 || end === -1 ? null : { from, to: end };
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

/** Why a label can't be placed: no chart has it, no one chart has all of them, x has it twice, or the stretch runs backwards. */
export type Fault = { readonly why: "missing" | "apart" | "repeated" | "backwards"; readonly labels: readonly string[] };

function faultOf(place: Named, charts: readonly Chart[]): Fault | null {
  const labels = named(place);
  const missing = labels.filter((label) => !charts.some(({ x }) => find(x, label) !== -1));

  if (missing.length > 0) return { why: "missing", labels: missing };
  const on = charts.filter(({ x }) => labels.every((label) => find(x, label) !== -1));

  if (labels.length > 0 && on.length === 0) return { why: "apart", labels };
  const repeated = labels.filter((label) => on.some(({ x }) => find(x, label, find(x, label) + 1) !== -1));

  if (repeated.length > 0) return { why: "repeated", labels: repeated };

  return labels.length === 0 || on.some(({ x }) => stretchOf(x, place) !== null) ? null : { why: "backwards", labels };
}

/** What is wrong with the first of a card's marks or stats that can't be placed, with every label missing beside it and each chart's labels; null when all can. */
export function misplaced(blocks: UiCard["blocks"]): (Fault & { readonly charts: ReadonlyArray<readonly string[]> }) | null {
  const shown = shownIn(blocks);
  const charts = shown.filter(isChart);
  const stats = shown.flatMap((block) => (block.type === "stats" ? block.items : []));
  // A mark is on its own chart; a stat may be about any.
  const sides = [...charts.map((chart) => ({ places: chart.marks ?? [], on: [chart] })), { places: stats, on: charts }];

  for (const { places, on } of sides) {
    const faults = places.flatMap((place) => faultOf(place, on) ?? []);
    const [first] = faults;
    const missing = faults.flatMap(({ why, labels }) => (why === "missing" ? labels : []));

    if (first) return { ...(missing.length > 0 ? { why: "missing", labels: [...new Set(missing)] } : first), charts: on.map(({ x }) => x) };
  }

  return null;
}

/** A chart whose series hold no value, or with none and no mark on its x; or a mark that says neither where nor how high. On a strip, which has no heights, a level says nothing. */
export function drawsNothing({ x, series, marks = [] }: Chart): boolean {
  if (series.length === 0) return marks.length === 0 || marks.some((mark) => named(mark).length === 0);

  return series.every(({ values }) => values.slice(0, x.length).every((value) => value === null)) || marks.some((mark) => mark.y === undefined && named(mark).length === 0);
}
