import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { cardOf, NoSuchLabel, type UiCard } from "../../src/cards/contract.ts";
import { type Chart, drawsNothing, misplaced, shownIn, stretchOf } from "../../src/cards/marks.ts";
import { BlockCard } from "../../src/ui/Blocks.tsx";
import { ListBlock, minutesOf, roomAfter, runsForward } from "../../src/ui/CardList.tsx";
import { ChartBlock } from "../../src/ui/Charts.tsx";
import { barsOf } from "../../src/ui/charts/bars.ts";
import { keyOf, rangeOf, tiedTo } from "../../src/ui/charts/links.ts";
import { curve, plotOf, type Point, runs, strideFor } from "../../src/ui/charts/plot.ts";
import { format, levelText, stackNames, ticksIn, widthOf } from "../../src/ui/charts/scale.ts";

const HOURS = ["6am", "7am", "8am", "9am", "10am", "11am", "12pm", "1pm", "2pm", "3pm", "4pm", "5pm", "6pm", "7pm", "8pm", "9pm"];

const chartOf = (more: Partial<Chart>): Chart => ({ type: "chart", kind: "line", x: HOURS, series: [], ...more });

const draw = (chart: Chart) => renderToStaticMarkup(createElement(ChartBlock, { chart }));

const PHONE = { width: 300, scale: 1 };

/** A path's every y, the points between included, as the browser would draw it. */
function heightsOf(path: string): number[] {
  const numbers = [...path.matchAll(/-?\d+(?:\.\d+)?(?:e-?\d+)?/g)].map(([each]) => Number(each));
  const out: number[] = [];
  let y0 = numbers[1]!;

  for (let index = 2; index < numbers.length; index += 6) {
    const [, y1 = 0, , y2 = 0, , y3 = 0] = numbers.slice(index, index + 6);

    for (let step = 0; step <= 20; step++) {
      const t = step / 20;
      const u = 1 - t;
      out.push(u ** 3 * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t ** 3 * y3);
    }

    y0 = y3;
  }

  return out;
}

describe("a curve", () => {
  it("goes through every point and never past one: no dip or bump the data lacks", () => {
    const points: Point[] = [[0, 10], [10, 10], [20, 80], [30, 80], [40, 5], [50, 30]];
    const path = curve(points);

    for (const [x, y] of points) expect(path).toContain(`${x},${y}`);
    const heights = heightsOf(path);
    points.slice(1).forEach(([, to], index) => {
      const from = points[index]![1];

      for (const y of heights.slice(index * 21, (index + 1) * 21)) {
        expect(y).toBeGreaterThanOrEqual(Math.min(from, to) - 1e-9);
        expect(y).toBeLessThanOrEqual(Math.max(from, to) + 1e-9);
      }
    });
  });

  it("breaks at a missing value, and a point alone between two gaps still shows", () => {
    const chart = chartOf({ x: ["a", "b", "c", "d", "e", "f"], series: [{ name: "s", values: [1, 2, null, 3, null, 4] }], aside: true });
    const plot = plotOf(chart, PHONE, false);

    expect(runs(plot.points[0]!).map((run) => run.length)).toEqual([2, 1, 1]);
    expect(plot.paths[0]!.match(/M/g)).toHaveLength(1);
    expect(plot.rings).toContainEqual({ point: plot.points[0]![3], hero: true });
    expect(runs([null, null])).toEqual([]);
  });

  it("treats values that stop early as missing, not as 0", () => {
    const plot = plotOf(chartOf({ x: ["a", "b", "c"], series: [{ name: "s", values: [50, 51] }] }), PHONE, false);

    expect(plot.points[0]![2]).toBeNull();
    expect(plot.ticks.map(({ text }) => text)).not.toContain("0");
  });
});

describe("ticks", () => {
  it("are round, a few, inside the range, and written with the decimals that tell them apart", () => {
    expect(ticksIn(-3.5, 3.9)).toEqual({ at: [-2, 0, 2], digits: 0 });
    expect(ticksIn(0, 1900).at).toEqual([0, 500, 1000, 1500]);
    const fine = ticksIn(0.01, 0.05);
    expect(new Set(fine.at.map((value) => format(value, "", fine.digits))).size).toBe(fine.at.length);

    for (const [low, high] of [[-1e6, 1e6], [0.0001, 0.0009], [99, 101], [-7, -2]] as const) {
      const { at } = ticksIn(low, high);

      expect(at.length).toBeGreaterThanOrEqual(2);
      expect(at.length).toBeLessThanOrEqual(6);
      expect(at.every((value) => value >= low - 1e-9 && value <= high + 1e-9)).toBe(true);
    }
  });

  it("writes money before its number, a minus as a minus, and a missing value as no data", () => {
    expect([format(-140, "$"), format(78.5, "$"), format(1140, "$"), format(-0.04, "°"), format(0, "°"), format(0.0004, "%"), format(1234.56, "$"), format(0.1 + 0.2, " h", 20), format(6.5, " h"), format(null, "$")]).toEqual(["−$140", "$78.50", "$1,140", "−0.04°", "0°", "0.0004%", "$1,234.56", "0.3 h", "6.5 h", "no data"]);
  });

  it("spaces the x labels evenly, so the last two never crowd", () => {
    for (const width of [260, 300, 620]) {
      const { below } = plotOf(chartOf({ series: [{ name: "t", values: HOURS.map((_, index) => index) }] }), { width, scale: 1 }, false);
      const gaps = below.slice(1).map(({ x }, index) => x - below[index]!.x);

      expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThan(0.001);
      expect(Math.min(...gaps)).toBeGreaterThan(widthOf("12pm", 1) + 10);
    }

    expect([strideFor(1, 0, 40), strideFor(16, 40, 50), strideFor(14, 20, 60)]).toEqual([1, 3, 3]);
  });
});

describe("marks", () => {
  const snow = { label: "Snow", at: "5pm", to: "6pm" };
  const light = { label: "Light snow", at: "8pm", to: "9pm" };

  it("sit over the labels they name, and two names that nearly touch take two rows", () => {
    const wide = plotOf(chartOf({ marks: [snow, light] }), { width: 640, scale: 1 }, false);
    const narrow = plotOf(chartOf({ marks: [snow, light] }), PHONE, false);

    expect(wide.spans.map(({ x0, x1 }) => [x0, x1])).toEqual([[wide.xs[11]! + 1.5, wide.xs[12]! - 1.5], [wide.xs[14]! + 1.5, wide.xs[15]! - 1.5]]);
    expect(new Set(wide.spans.map(({ name }) => name.y)).size).toBe(1);
    expect(new Set(narrow.spans.map(({ name }) => name.y)).size).toBe(2);
    expect(stackNames([[0, 40], [50, 90], [120, 150]]).map(({ row }) => row)).toEqual([0, 1, 0]);
  });

  it("fill with the same dots each time the card draws", () => {
    const chart = chartOf({ marks: [snow] });

    expect(plotOf(chart, PHONE, false)).toEqual(plotOf(chart, PHONE, false));
  });

  it("with only a height are levels, inside the range even when no value comes near", () => {
    const plot = plotOf(chartOf({ x: ["a", "b"], series: [{ name: "s", values: [5, 6] }], marks: [{ label: "Goal", y: 20 }] }), PHONE, false);

    expect(plot.levels).toHaveLength(1);
    expect(plot.levels[0]).toBeGreaterThanOrEqual(plot.top);
    expect(plot.names.map(({ text }) => text)).toContain("Goal 20");
  });

  it("with a height are levels whatever else they say, at their own height among the values, with it written once", () => {
    const series = [{ name: "s", values: [0, 10] }];
    const plot = plotOf(chartOf({ x: ["a", "b"], series, marks: [{ label: "Limit", y: 2.5, at: "a", to: "b" }, { label: "Top 7.5", y: 7.5, at: "" }] }), PHONE, false);
    const [low = 0, high = 0] = plot.points[0]!.map((point) => point![1]);

    expect(plot.spans).toEqual([]);
    expect(plot.levels.map((y) => (low - y) / (low - high))).toEqual([expect.closeTo(0.25), expect.closeTo(0.75)]);
    expect(plot.names.map(({ text }) => text)).toEqual(expect.arrayContaining(["Limit 2.5", "Top 7.5"]));
    expect([levelText({ label: "limit $1,800", y: 1800 }, "$", 1, 300, 1), levelText({ label: "A goal with a very long name", y: 2000 }, "$", 1, 120, 1)]).toEqual(["limit $1,800", "A goal wi… $2,000"]);
  });

  it("are dotted only when they fall, and two that touch keep a gap", () => {
    const names = ["Snow", "Light rain", "Drop-off", "No snow", "Cloudy"];
    const plot = plotOf(chartOf({ marks: names.map((label, index) => ({ label, at: HOURS[index]!, to: HOURS[index + 1]! })) }), PHONE, false);

    expect(plot.spans.map(({ dots }) => dots.length > 0)).toEqual([true, true, false, false, false]);
    plot.spans.slice(1).forEach(({ x0 }, index) => expect(x0 - plot.spans[index]!.x1).toBeCloseTo(3));
    const many = plotOf(chartOf({ x: HOURS, series: [{ name: "t", values: [1] }], marks: Array.from({ length: 12 }, () => ({ label: "Snow", at: "6am", to: "9pm" })) }), { width: 1000, scale: 1 }, false);

    expect(many.spans.flatMap(({ dots }) => dots).length).toBeLessThan(620);
  });

  it("find a label whatever its case, and none for one x lacks or a stretch that runs backwards", () => {
    expect(stretchOf(HOURS, { at: " 7AM", to: "9am" })).toEqual({ from: 1, to: 3 });
    expect(stretchOf(HOURS, { at: "7am", to: " " })).toEqual({ from: 1, to: 1 });
    expect(stretchOf(HOURS, { at: "9pm", to: "6am" })).toBeNull();
    expect(draw(chartOf({ series: [{ name: "t", values: [1, 2] }], marks: [{ label: "Night", at: "9pm", to: "6am" }] }))).not.toContain("Night");
    expect(stretchOf(HOURS, { at: "7am", to: "10pm" })).toBeNull();
    expect(stretchOf(HOURS, {})).toBeNull();
  });
});

describe("a stat tied to a chart", () => {
  const chart = chartOf({ series: [{ name: "t", values: HOURS.map(() => 1) }] });
  const pickup = { label: "Pickup", value: "3°", at: "2pm", to: "4pm" };

  it("lights its stretch; one that names nothing, or a label not there, is a plain number", () => {
    expect(tiedTo(chart, [pickup, { label: "Runs", value: 4 }, { ...pickup, to: "10pm" }])).toEqual([{ key: keyOf(pickup), stat: pickup, chart, stretch: { from: 8, to: 10 } }]);
    expect(tiedTo({ ...chart, kind: "bar" }, [pickup])).toEqual([]);
  });

  it("is looked for on every chart of the card, in its tabs and columns too", () => {
    const deep = [{ type: "columns" as const, columns: [[{ type: "stats" as const, items: [pickup] }], [{ type: "tabs" as const, tabs: [{ label: "a", blocks: [chart] }, { label: "b", blocks: [chart] }] }]] }];

    expect(shownIn(deep).map(({ type }) => type)).toEqual(["stats", "chart", "chart"]);
    expect(misplaced(deep)).toBeNull();
    expect(misplaced([{ type: "stats", items: [{ ...pickup, to: "4 pm" }] }, chart])).toEqual({ why: "missing", labels: ["4 pm"], charts: [HOURS] });
    expect(misplaced([{ type: "stats", items: [pickup] }])).toEqual({ why: "missing", labels: ["2pm", "4pm"], charts: [] });
  });

  it("is refused with what is wrong and nothing else, each chart's labels listed", () => {
    const refusal = (...blocks: UiCard["blocks"]) => {
      const lost = misplaced(blocks);

      return lost && new NoSuchLabel(lost).refusal;
    };

    const days = { ...chart, x: ["Mon", "Tue", "mon"] };
    const stat = (at: string, to: string): UiCard["blocks"][number] => ({ type: "stats", items: [{ label: "n", value: 1, at, to }] });

    expect(refusal({ ...chart, x: ["a", "b"] }, days, stat("a", "Wed"))).toBe('Not shown: no x label reads "Wed". at and to must each be one of one chart\'s x labels exactly. Chart 1: "a", "b". Chart 2: "Mon", "Tue", "mon".');
    expect(refusal({ ...chart, x: ["a", "b"] }, days, stat("a", "Tue"))).toContain('no one chart has both "a" and "Tue"');
    expect(refusal(days, stat("Mon", "Tue"))).toContain('x has "Mon" more than once');
    expect(refusal(days, stat("Tue", "Tue"))).toBeNull();
    expect(refusal({ ...chart, marks: [{ label: "Night", at: "9pm", to: "6am" }] })).toContain("a stretch over midnight on one day's chart is two marks");
  });

  it("says its stretch, unless its own words do", () => {
    const said = (label: string, detail = "") => rangeOf(tiedTo(chart, [{ ...pickup, label, detail }])[0]!);

    expect([said("Pickup"), said("Pickup 2pm – 4pm"), said("Pickup", "2PM to 4pm"), said("Pickup 2pm")]).toEqual(["2pm–4pm", null, null, "2pm–4pm"]);
  });
});

describe("a chart with nothing to draw", () => {
  const empty = [{ name: "s", values: [null, null] }];

  it("is one whose series are all missing, or a strip with no mark on x or a level, which it has no height for", () => {
    const at = { label: "m", at: "6am" };
    const y = { label: "m", y: 3 };
    const full = [{ name: "s", values: [null, 0] }];

    expect([{ series: empty }, { series: empty, marks: [y] }, {}, { marks: [at, y] }, { series: full, marks: [{ label: "m", at: "" }] }].map((more) => drawsNothing(chartOf(more)))).toEqual([true, true, true, true, true]);
    expect([{ series: full }, { marks: [at] }, { series: full, marks: [at, y] }].map((more) => drawsNothing(chartOf(more)))).toEqual([false, false, false]);
  });
});

describe("a line chart", () => {
  const two = chartOf({ x: ["a", "b", "c"], unit: "°", series: [{ name: "Now", values: [1, 2, 3] }, { name: "Before", values: [4, null, 6] }], marks: [{ label: "Goal", y: 5 }, { label: "Rain", at: "a", to: "b" }] });

  it("says every series' ends, its levels and its marks before it is read", () => {
    expect(draw(two)).toContain('aria-valuetext="a to c, Now 1° to 3°, Before 4° to 6°, Goal 5°, Rain a–b"');
  });

  it("rings a point that stands alone in any series", () => {
    expect(plotOf(two, PHONE, false).rings.map(({ hero }) => hero)).toEqual([false, false]);
  });

  it("as a ribbon names both its series and draws its levels", () => {
    const html = draw({ ...two, aside: true });

    for (const words of ["Now</li>", "Before</li>", "Goal 5°</text>"]) expect(html).toContain(words);
  });

  it("says a long unit in its label, not on each number", () => {
    const html = draw({ ...two, label: "Load", unit: " requests per minute" });

    expect(html).toContain("Load · requests per minute");
    expect(html).toContain(">Goal 5</text>");
    expect(html.match(/<text[^>]*>[^<]*requests/g)).toBeNull();
  });
});

describe("the names of two lines", () => {
  const week = chartOf({
    x: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
    series: [{ name: "Last week", values: [820, 904, 1010, 980, 870, 410, 390] }, { name: "This week", values: [910, 1105, 1290, 1240, 1020, 520, null] }],
    unit: " visits"
  });

  it("are on the plot where each has a clear place, and in the legend where one would sit on a line", () => {
    const wide = plotOf(week, { width: 640, scale: 1 }, false);
    const narrow = plotOf(week, PHONE, false);

    expect([wide.legend, wide.names.map(({ text }) => text)]).toEqual([false, ["Last week", "This week"]]);
    expect([narrow.legend, narrow.names]).toEqual([true, []]);
  });

  it("are on the outer side of their lines, not between them", () => {
    const { names, points } = plotOf(week, { width: 640, scale: 1 }, false);
    const on = (index: number, x = 0) => points[index]?.find((point) => point !== null && Math.abs(point[0] - x) < 5)?.[1];

    // This week's line is the upper one.
    expect(names[1]?.y).toBeLessThan(on(1, names[1]?.x) ?? 0);
  });

  it("stay off the numbers of the axis", () => {
    const cold = chartOf({ series: [{ name: "Temperature", values: [0.36, 0.63, 0.45, 0.9, 2.1, 2.5, 2.85, 3.2, 3.3, 2.75, 2.75, 1.9, 1.65, 1.65, 1.65, 1.55] }, { name: "Feels like", values: [-2.77, -2.5, -2.9, -2.14, -1.38, -0.94, -0.49, -0.27, 0, 0.09, -0.09, -0.76, -1.38, -1.87, -1.69, -1.78] }], marks: [{ label: "Snow", at: "5pm", to: "6pm" }, { label: "Light snow", at: "8pm", to: "9pm" }, { label: "Freezing", y: 0 }], unit: "°" });
    const plots = [240, 260, 280, 300, 320].map((width) => plotOf(cold, { width, scale: 1 }, true));
    const hanging = plots.flatMap(({ x0, names }) => names.filter(({ x, anchor, text }) => x - widthOf(text, 1) * { start: 0, middle: 0.5, end: 1 }[anchor] < x0));

    expect(hanging).toEqual([]);
  });
});

describe("bars", () => {
  const net = chartOf({ kind: "bar", x: ["Aug", "Sep", "Oct"], unit: "$", series: [{ name: "Net", values: [320, -140, null] }] });

  it("grow both ways from zero, and a missing one has no bar and no number", () => {
    const bars = barsOf(net);
    const html = draw(net);

    expect([bars.low, bars.high]).toEqual([-140, 320]);
    expect(bars.rows.map(({ bars: [bar] }) => [bar!.up.length, bar!.down.length, bar!.total])).toEqual([[1, 0, 320], [0, 1, -140], [0, 0, null]]);
    expect(html).toContain("−$140");
    expect(html).toContain('data-zero="true"');
    expect(html).toContain('data-missing="true"');
    expect(html).toContain("Oct, no data");
  });

  it("stack what is over zero to one side and what is under it to the other", () => {
    const bars = barsOf(chartOf({ kind: "bar", stacked: true, x: ["a"], series: [{ name: "in", values: [5] }, { name: "out", values: [-3] }, { name: "gone", values: [null] }] }));

    expect([bars.low, bars.high, bars.rows[0]!.bars[0]!.total]).toEqual([-3, 5, 2]);
    expect(barsOf(chartOf({ kind: "bar", stacked: true, x: ["a"], series: [0.1, 0.2, -0.3].map((value) => ({ name: "s", values: [value] })) })).rows[0]!.bars[0]!.total).toBe(0);
  });

  it("alone in one row are a meter that reaches its limit", () => {
    const bars = barsOf(chartOf({ kind: "bar", stacked: true, x: ["Spent"], series: [{ name: "Food", values: [412] }, { name: "Fun", values: [186] }], marks: [{ label: "Limit", y: 1800 }] }));

    expect([bars.meter, bars.high]).toEqual([true, 1800]);
  });
});

describe("a donut", () => {
  it("gives a missing or negative share no slice, and the rest go once around", () => {
    const html = draw(chartOf({ kind: "donut", x: ["a", "b", "c", "d"], series: [{ name: "s", values: [30, 10, null, -5] }] }));
    const dashes = [...html.matchAll(/stroke-dasharray="([\d.]+) ([\d.]+)"/g)].map(([, dash, space]) => [Number(dash), Number(space)] as const);

    expect(dashes).toHaveLength(2);

    for (const [dash, space] of dashes) expect(dash + space).toBeCloseTo(100);
    expect(html).toContain("75%");
    expect(html).toContain("no data");
  });

  it("starts each slice where the one before ends, and says a percent once", () => {
    const html = draw(chartOf({ kind: "donut", unit: "%", x: ["a", "b", "c"], series: [{ name: "s", values: [46, 30, 24] }] }));
    const starts = [...html.matchAll(/stroke-dashoffset="(-?[\d.]+)"/g)].map(([, offset]) => Number(offset));

    expect(starts.map((start) => starts[0]! - start)).toEqual([0, expect.closeTo(46), expect.closeTo(76)]);
    expect(html.match(/46%/g)).toHaveLength(1);
  });

  it("does not call a sliver nothing", () => {
    expect(draw(chartOf({ kind: "donut", x: ["a", "b"], series: [{ name: "s", values: [999, 1] }] }))).toContain("&lt;1%");
  });
});

describe("a list with a clock time in every meta", () => {
  it("reads times as written, and leaves more room after a longer wait", () => {
    expect(["6:10", "12am", "12:30 pm", "23:55", "41s", "9"].map(minutesOf)).toEqual([370, 0, 750, 1435, null, null]);
    expect(roomAfter(60, 120)).toBeLessThan(roomAfter(60, 600));
  });

  it("is a day's plan only when its times run forward, over one midnight at most", () => {
    const runs = (...metas: string[]) => runsForward(metas.map(minutesOf));

    expect([runs("6:10", "7:00", "7:00"), runs("10pm", "2am", "6am"), runs("9pm", "7am")]).toEqual([true, true, true]);
    expect([runs("3:41", "4:05", "2:58"), runs("4pm", "2pm", "9am"), runs("10pm", "2am", "1am"), runs("9am"), runs("9am", "soon")]).toEqual([false, false, false, false, false]);
  });

  it("shows what needs attention as that, not as done", () => {
    const html = renderToStaticMarkup(createElement(ListBlock, { label: undefined, items: [{ title: "Paid", tone: "success" }, { title: "Late", tone: "warning" }, { title: "Lost", tone: "error" }] }));

    expect([...html.matchAll(/data-state="(\w+)"/g)].map(([, state]) => state)).toEqual(["done", "alert", "alert"]);
    expect(html).toContain("Attention: </span>Late");
  });
});

describe("a card with a subtitle and no title", () => {
  it("shows the subtitle", () => {
    const ui: UiCard = { subtitle: "Flight · Friday", blocks: [{ type: "text", text: "On time" }] };

    expect(renderToStaticMarkup(createElement(BlockCard, { call: "c", ui, answer: null, open: false }))).toContain('<p class="ui-subtitle">Flight · Friday</p>');
  });
});

describe("a card stored before marks, colours and missing values", () => {
  it("still draws each of its charts, its icon ignored", () => {
    const old = {
      title: "Steps",
      icon: "📅",
      blocks: [
        { type: "chart", kind: "line", label: "Steps", x: ["mon", "tue"], series: [{ name: "me", values: [1, 2.5] }], stacked: false, unit: "k" },
        { type: "chart", kind: "bar", x: ["a", "b"], series: [{ name: "s", values: [1] }] },
        { type: "chart", kind: "donut", x: ["a", "b"], series: [{ name: "s", values: [1, 3] }] },
        { type: "chart", kind: "line", x: ["only"], series: [{ name: "s", values: [4] }] },
        { type: "chart", kind: "line", x: ["a", "b"], series: [{ name: "s", values: [] }] }
      ]
    };

    const charts = shownIn(cardOf(JSON.stringify(old))!.blocks).filter((block) => block.type === "chart");
    const drawn = charts.map(draw);

    expect(drawn).toHaveLength(5);
    expect(drawn.join("")).not.toMatch(/NaN|Infinity|undefined/);
  });
});
