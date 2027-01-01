import { type Chart, type Stretch, stretchOf } from "../../cards/contract";
import { random } from "../../avatars/contract";
import { exact, fitted, format, levelText, shortUnit, stackNames, ticksIn, widthOf } from "./scale";

/** Where everything on a line chart goes, from its numbers and the room it has: a curve with its axis, a thin ribbon (`aside`), or a strip of marks alone. */

export type Point = readonly [x: number, y: number];

type Anchor = "start" | "middle" | "end";

type Label = { readonly x: number; readonly y: number; readonly anchor: Anchor; readonly text: string };

export type Form = "full" | "aside" | "strip";

export type Frame = { readonly width: number; /** The reader's text size, 1 as drawn. */ readonly scale: number };

type Dot = { readonly x: number; readonly y: number; readonly r: number; readonly opacity: number };

type Box = readonly [x0: number, y0: number, x1: number, y1: number];

/** A mark on x: what it is called, where, and the stipple over it when it is something falling. */
type Span = Stretch & { readonly label: string; readonly x0: number; readonly x1: number; readonly dots: readonly Dot[]; readonly name: Label; /** A rule from a name in an upper row down to its mark. */ readonly leader: readonly [x: number, y0: number] | null };

export type Plot = {
  readonly form: Form;
  readonly height: number;
  readonly top: number;
  readonly base: number;
  readonly x0: number;
  readonly x1: number;
  /** Where each x is. */
  readonly xs: readonly number[];
  readonly ticks: ReadonlyArray<{ readonly y: number; readonly text: string; readonly zero: boolean }>;
  readonly spans: readonly Span[];
  readonly levels: readonly number[];
  /** Each series' points, null where a value is missing. */
  readonly points: ReadonlyArray<ReadonlyArray<Point | null>>;
  readonly paths: readonly string[];
  /** The points drawn as rings. */
  readonly rings: ReadonlyArray<{ readonly point: Point; readonly hero: boolean }>;
  readonly names: ReadonlyArray<Label & { readonly hero: boolean }>;
  /** Whether its lines are named in a legend: too many to name on the plot, or a name had no clear place there. */
  readonly legend: boolean;
  readonly below: readonly Label[];
  /** Decimals its values are read with. */
  readonly digits: number;
};

const mean = (a: number, b: number) => (a * b <= 0 ? 0 : (2 * a * b) / (a + b));

/** A monotone cubic through the points: it never passes a value the data does not have. */
export function curve(points: readonly Point[]): string {
  const [first] = points;

  if (first === undefined || points.length < 2) return "";
  const pairs = points.slice(1).map((to, index) => ({ from: points[index] ?? to, to }));
  const slopes = pairs.map(({ from, to }) => (to[1] - from[1]) / (to[0] - from[0]));

  const tangents = points.map((_, index) => {
    const before = slopes[index - 1];
    const after = slopes[index];

    return before === undefined || after === undefined ? (before ?? after ?? 0) : mean(before, after);
  });

  return pairs.reduce((path, { from, to }, index) => {
    const third = (to[0] - from[0]) / 3;
    const leaving = from[1] + (tangents[index] ?? 0) * third;
    const arriving = to[1] - (tangents[index + 1] ?? 0) * third;

    return `${path}C${from[0] + third},${leaving} ${to[0] - third},${arriving} ${to[0]},${to[1]}`;
  }, `M${first[0]},${first[1]}`);
}

/** The points between gaps, run by run. */
export function runs(points: ReadonlyArray<Point | null>): Point[][] {
  const out: Point[][] = [[]];

  for (const point of points) {
    if (point === null) out.push([]);
    else out.at(-1)?.push(point);
  }

  return out.filter((run) => run.length > 0);
}

const formOf = (chart: Chart): Form => (chart.series.length === 0 ? "strip" : chart.aside === true ? "aside" : "full");

export function valueAt(series: Chart["series"][number] | undefined, index: number): number | null {
  const value = series?.values[index] ?? null;

  return value === null ? null : exact(value);
}

/** A mark with a height is a level, whatever else it says. */
const isLevel = (mark: NonNullable<Chart["marks"]>[number]): mark is typeof mark & { y: number } => mark.y !== undefined;

export const levelsOf = (chart: Chart) => (chart.marks ?? []).filter(isLevel);

/** The range a plot covers: its values and levels with room around them, never forced to zero. */
function rangeOf(chart: Chart, form: Form) {
  const values = chart.series.flatMap((series) => chart.x.flatMap((_, index) => valueAt(series, index) ?? []));
  const all = values.length === 0 ? [] : [...values, ...levelsOf(chart).map((level) => level.y)];

  if (all.length === 0) return { low: 0, high: 1, digits: 0 };
  const low = Math.min(...all);
  const high = Math.max(...all);
  const span = high - low || Math.abs(high) || 1;
  const pad = span * (chart.series.length === 1 || form === "aside" ? 0.17 : 0.1);

  return { low: low - pad, high: high + pad, digits: Math.min(20, Math.max(1, 1 - Math.floor(Math.log10(span)))) };
}

/** How many x labels to skip between two, so the ones drawn are evenly spaced and never touch: one that ends on the last x if it costs little. */
export function strideFor(count: number, gap: number, widest: number): number {
  const last = count - 1;

  if (last < 1) return 1;
  const least = Math.min(last, Math.ceil(widest / gap));
  const even = Array.from({ length: least + 2 }, (_, index) => least + index).find((stride) => last % stride === 0);

  return even ?? least;
}

/** Above how many labels' widths a label's neighbours start, at the charts' text size. */
const LABEL_GAP = 20;

type Axis = { readonly x0: number; readonly x1: number; readonly xs: readonly number[]; readonly labels: ReadonlyArray<{ readonly x: number; readonly text: string }> };

/** The x positions and the labels under them, each centred on its own x, so the plot is inset by half a label where one would stick out. */
function axisOf(chart: Chart, form: Form, { width, scale }: Frame, gutter: number): Axis {
  const count = chart.x.length;
  const edge = form === "strip" ? 12 : 6;
  const widest = Math.min(Math.max(...chart.x.map((label) => widthOf(label, scale))), width / 3);
  const half = form === "aside" ? 0 : widest / 2;
  const x0 = Math.max(gutter, edge, form === "full" ? 0 : half);
  const x1 = width - Math.max(edge, half);
  const gap = count > 1 ? (x1 - x0) / (count - 1) : 0;
  const xs = chart.x.map((_, index) => (count > 1 ? x0 + index * gap : (x0 + x1) / 2));
  const stride = strideFor(count, gap, widest + LABEL_GAP * scale);
  const labels = chart.x.flatMap((label, index) => (index % stride === 0 ? [{ x: xs[index] ?? 0, text: fitted(label, widest + 1, scale) }] : []));

  return { x0, x1, xs, labels };
}

/** What falls, and so is drawn as dots; any other stretch is a plain band. "No snow" is not falling. */
const FALLING = /(?<!\bno )\b(snow(fall|s|ing|y)?|rain(fall|s|ing|y)?|sleet|hail|drizzle|flurr(y|ies)|showers)\b/i;

/** The most dots one chart draws. */
const DOTS = 600;

/** Half the gap between two stretches that touch. */
const INSET = 1.5;

/** Scattered dots that fill a stretch: the same ones each time it draws. */
function stipple(seed: string, [x0, y0, x1, y1]: Box, room: number): Dot[] {
  const next = random(seed);

  return Array.from({ length: Math.round(((x1 - x0) * (y1 - y0)) / room) }, () => ({
    x: x0 + next() * (x1 - x0),
    y: y0 + 2 + next() * (y1 - y0 - 4),
    r: 0.55 + next() * 0.75,
    opacity: 0.3 + next() * 0.6
  }));
}

const ROW = 15;

type Placed = Stretch & { readonly label: string; readonly text: string; readonly x0: number; readonly x1: number; readonly left: number; readonly right: number; readonly anchor: Anchor };

/** The marks on x, left to right, each with its name starting at its left edge, or ending at its right where it would run off. */
function marksOn(chart: Chart, xs: readonly number[], { width, scale }: Frame): Placed[] {
  return (chart.marks ?? [])
    .flatMap((mark): Placed[] => {
      const stretch = stretchOf(chart.x, mark);

      if (stretch === null) return [];
      const x0 = xs[stretch.from] ?? 0;
      const x1 = xs[stretch.to] ?? x0;
      const text = fitted(mark.label, width * 0.6, scale);
      const wide = widthOf(text, scale);
      const over = x0 + wide > width;
      const left = over ? Math.max(0, x1 - wide) : x0;

      return [{ ...stretch, label: mark.label, text, x0, x1, left, right: left + wide, anchor: over && x1 >= wide ? "end" : "start" }];
    })
    .toSorted((a, b) => a.left - b.left);
}

type Written = Label & { readonly width: number };

type Candidate = Written & { /** What choosing it costs. */ readonly cost: number };

const boxOf = ({ x, y, anchor, width }: Written, scale: number): Box => {
  const x0 = anchor === "end" ? x - width : anchor === "middle" ? x - width / 2 : x;

  return [x0, y - 11 * scale, x0 + width, y + 3 * scale];
};

const meet = (a: Box, b: Box) => a[0] < b[2] + 4 && a[2] > b[0] - 4 && a[1] < b[3] && a[3] > b[1];

/** A line's points with more between them, so a steep stretch counts where a name would cross it. */
const between = (points: readonly Point[]): Point[] =>
  points.flatMap((point, index) => {
    const [x, y] = points[index + 1] ?? point;

    return [0, 0.25, 0.5, 0.75].map((along): Point => [point[0] + (x - point[0]) * along, point[1] + (y - point[1]) * along]);
  });

/** Puts names where they are furthest from the lines and off each other, the marks' names first. */
function placer(lines: readonly Point[], spans: readonly Span[], [top, bottom]: readonly [number, number], scale: number) {
  const taken = spans.map(({ name }) => boxOf({ ...name, width: widthOf(name.text, scale) }, scale));
  const soft = spans.filter(({ x0, x1 }) => x1 > x0);

  const score = (candidate: Candidate) => {
    const box = boxOf(candidate, scale);
    const middle = (box[1] + box[3]) / 2;
    const near = Math.min(50, ...lines.flatMap(([x, y]) => (x >= box[0] - 8 && x <= box[2] + 8 ? [Math.abs(y - middle)] : [])));
    const clear = near >= 8 * scale;
    const crossed = soft.filter(({ x0, x1 }) => box[0] < x1 + 4 && box[2] > x0 - 4).length;
    const blocked = taken.filter((each) => meet(box, each)).length + (box[1] < top || box[3] > bottom ? 1 : 0);

    return { clear, score: near - (clear ? 0 : 100) - candidate.cost - crossed * 40 - blocked * 200 };
  };

  return (candidates: readonly Candidate[]): Label & { readonly clear: boolean } => {
    const [best] = candidates.map((candidate) => ({ candidate, ...score(candidate) })).toSorted((a, b) => b.score - a.score);
    const { x = 0, y = 0, anchor = "start", text = "" } = best?.candidate ?? {};

    if (best !== undefined) taken.push(boxOf(best.candidate, scale));

    return { x, y, anchor, text, clear: best?.clear ?? true };
  };
}

/** A line's high and its low, once when it is flat. */
function endsOf(points: readonly Point[]): ReadonlyArray<{ readonly point: Point; readonly up: boolean }> {
  const sorted = points.toSorted((a, b) => a[1] - b[1]);
  const [high] = sorted;
  // Of equal lows the first is named, as of equal highs.
  const low = points.find((point) => point[1] === sorted.at(-1)?.[1]);

  if (high === undefined || low === undefined) return [];

  return high[1] === low[1] ? [{ point: high, up: true }] : [{ point: high, up: true }, { point: low, up: false }];
}

/** Over a high, under a low, kept inside the plot. */
function besidePoint([at, y]: Point, up: boolean, text: string, { x0, x1 }: Axis, scale: number): Candidate[] {
  const width = widthOf(text, scale);
  const x = Math.max(x0 + width / 2, Math.min(x1 - width / 2, at));
  const spot = { x, anchor: "middle" as const, text, width };

  return [
    { ...spot, y: y - 9, cost: up ? 0 : 30 },
    { ...spot, y: y + 7 + 11 * scale, cost: up ? 30 : 0 }
  ];
}

/** Over and under a line, at its ends and at each point between, and a little further off where another line is close. Between two lines a name could be either's, so the outer side is cheaper. */
function besideLine(points: readonly Point[], text: string, all: readonly Point[], { x0, x1 }: Axis, scale: number): Candidate[] {
  const width = widthOf(text, scale);

  return points.flatMap((point, index) => {
    const [anchor, cost]: readonly [Anchor, number] = index === points.length - 1 ? ["end", 0] : index === 0 ? ["start", 4] : ["middle", 12];
    const x = anchor === "end" ? Math.min(x1, point[0]) : anchor === "start" ? Math.max(x0 + 4, point[0]) : Math.max(x0 + 4 + width / 2, Math.min(x1 - width / 2, point[0]));
    const place = { x, anchor, text, width };
    const over = all.some(([at, y]) => at === point[0] && y < point[1]) ? 30 : 0;
    const under = all.some(([at, y]) => at === point[0] && y > point[1]) ? 30 : 0;

    return [0, 7].flatMap((off) => [
      { ...place, y: point[1] - 9 - off, cost: cost + off * 2 + over },
      { ...place, y: point[1] + 6 + 11 * scale + off, cost: cost + off * 2 + under }
    ]);
  });
}

function besideLevel(y: number, text: string, { x0, x1 }: Axis, scale: number): Candidate[] {
  const width = widthOf(text, scale);

  const spots: ReadonlyArray<readonly [number, Anchor, number]> = [
    [x0 + 4, "start", 0],
    [x1, "end", 2],
    [(x0 + x1) / 2, "middle", 3]
  ];

  return spots.flatMap(([x, anchor, cost]) => [y - 6, y + 3 + 11 * scale].map((at) => ({ x, y: at, anchor, text, width, cost })));
}

/** Lines are named on the plot up to this many; more take a legend. */
const NAMED = 3;

/** A ribbon has no room for names, so two lines there already take one. */
const tooMany = (chart: Chart) => chart.series.length > (formOf(chart) === "aside" ? 1 : NAMED);

/** The room over, in and under the plot. */
function heights(form: Form, rows: number, linked: boolean, scale: number) {
  const above = { full: rows > 0 ? 9 : 10, aside: 2 + 14 * scale, strip: rows > 0 ? 5 : 2 }[form];
  const inside = { full: 150, aside: 40, strip: 34 }[form];
  const below = { full: 26, aside: 18, strip: linked ? 32 : 24 }[form];
  const top = above + rows * ROW * scale;

  return { top, base: top + inside, height: top + inside + below * (form === "aside" ? scale : 1) + (form === "aside" ? 0 : 13 * (scale - 1)) };
}

/** The marks on x with their names stacked over the plot, and how many rows those take. */
function spansOf(chart: Chart, form: Form, axis: Axis, frame: Frame) {
  const placed = marksOn(chart, axis.xs, frame);
  const names = stackNames(placed.map(({ left, right }) => [left, right]));
  const rows = Math.max(0, ...names.map(({ row }) => row + 1));

  const draw = (top: number, base: number) => {
    const falling = placed.reduce((sum, { label, x0, x1 }) => sum + (FALLING.test(label) ? x1 - x0 : 0), 0);
    const room = Math.max(form === "strip" ? 26 : 44, (falling * (base - top)) / DOTS);

    return placed.map(({ text, left, right, anchor, ...mark }, index): Span => {
      const inset = mark.x1 - mark.x0 > 4 * INSET ? INSET : 0;
      const [x0, x1] = [mark.x0 + inset, mark.x1 - inset];
      const up = rows - 1 - (names[index]?.row ?? 0);
      const y = top - 7 - up * ROW * frame.scale;
      const x = anchor === "end" ? right : left;

      return {
        ...mark,
        x0,
        x1,
        dots: FALLING.test(mark.label) ? stipple(`${mark.label}${mark.from}`, [x0, top, x1, base], room) : [],
        name: { x, y, anchor, text },
        leader: up > 0 ? [Math.min(x1, Math.max(x0, x)), y + 4] : null
      };
    });
  };

  return { rows, draw };
}

/** The words on the plot: a lone line's high and low, the name of each of several, and each level. */
function namesOf(chart: Chart, form: Form, axis: Axis, { width, scale }: Frame, lines: Plot["points"], spans: readonly Span[], [top, base, height]: readonly [number, number, number], yOf: (value: number) => number, digits: number): Pick<Plot, "names" | "legend"> {
  const known = lines.map((line) => line.filter((point) => point !== null));
  const fit = (text: string) => fitted(text, width / 2, scale);
  const [hero = []] = lines;

  const unit = shortUnit(chart);

  const levels = (place: ReturnType<typeof placer>) => levelsOf(chart).map((level) => ({ ...place(besideLevel(yOf(level.y), levelText(level, unit, digits, width / 2, scale), axis, scale)), hero: false }));

  if (chart.series.length === 1) {
    // A lone line's low may be written under its plot.
    const place = placer([], spans, [0, form === "aside" ? height : base + 8 * scale], scale);
    const ends = endsOf(known[0] ?? []).map(({ point, up }) => ({ ...place(besidePoint(point, up, format(valueAt(chart.series[0], hero.indexOf(point)), unit, digits), axis, scale)), hero: false }));

    return { names: [...ends, ...levels(place)], legend: false };
  }

  const level = levelsOf(chart).flatMap(({ y }) => axis.xs.map((x): Point => [x, yOf(y)]));
  const place = placer([...known.flatMap(between), ...level], spans, [form === "aside" ? 0 : top, base], scale);
  const named = form === "full" && !tooMany(chart) ? known : [];
  const names = named.flatMap((line, index) => (line.length === 0 ? [] : [{ ...place(besideLine(line, fit(chart.series[index]?.name ?? ""), known.flat(), axis, scale)), hero: index === 0 }]));

  const legend = tooMany(chart) || names.some(({ clear }) => !clear);

  return { names: [...(legend ? [] : names), ...levels(place)], legend };
}

/** One line's points drawn as rings: any that stands alone between gaps, and of the hero each of a few, and a ribbon's high and low. */
function ringsOf(chart: Chart, form: Form, line: ReadonlyArray<Point | null>, hero: boolean): Plot["rings"] {
  const known = line.filter((point) => point !== null);
  const every = form === "full" && chart.series.length === 1 && chart.x.length <= 16;
  const ends = form === "aside" && hero ? endsOf(known).map(({ point }) => point) : [];

  return line.flatMap((point, index) => (point !== null && (every || ends.includes(point) || (!line[index - 1] && !line[index + 1])) ? [{ point, hero }] : []));
}

/** `linked`: a stat is tied to a stretch of it, so a small bar for it runs under the plot. */
export function plotOf(chart: Chart, frame: Frame, linked: boolean): Plot {
  const form = formOf(chart);
  const { scale } = frame;
  const range = rangeOf(chart, form);
  const ticks = range.digits === 0 || form !== "full" ? { at: [], digits: 0 } : ticksIn(range.low, range.high);
  const written = ticks.at.map((value) => format(value, shortUnit(chart), ticks.digits));
  const axis = axisOf(chart, form, frame, written.length > 0 ? Math.max(...written.map((text) => widthOf(text, scale))) + 8 : 0);
  const marks = spansOf(chart, form, axis, frame);
  const { top, base, height } = heights(form, marks.rows, linked, scale);
  const yOf = (value: number) => top + ((range.high - value) / (range.high - range.low)) * (base - top);
  const spans = marks.draw(top, base);

  const points = chart.series.map((series) =>
    axis.xs.map((x, index): Point | null => {
      const value = valueAt(series, index);

      return value === null ? null : [x, yOf(value)];
    })
  );

  return {
    form,
    height,
    top,
    base,
    x0: axis.x0,
    x1: axis.x1,
    xs: axis.xs,
    ticks: ticks.at.map((value, index) => ({ y: yOf(value), text: written[index] ?? "", zero: value === 0 })),
    spans,
    levels: levelsOf(chart).map(({ y }) => yOf(y)),
    points,
    paths: points.map((line) => runs(line).map(curve).join("")),
    rings: points.flatMap((line, index) => ringsOf(chart, form, line, index === 0)),
    ...namesOf(chart, form, axis, frame, points, spans, [top, base, height], yOf, range.digits),
    below: form === "aside" ? [] : axis.labels.map(({ x, text }) => ({ x, y: base + (linked ? 11 : 6) + 11 * scale, anchor: "middle", text })),
    digits: range.digits
  };
}
