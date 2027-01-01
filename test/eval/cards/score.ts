import type { UiCard } from "../../../src/cards/contract.ts";
import { type Chart, isChart, misplaced, shownIn, type Stat, stretchOf } from "../../../src/cards/marks.ts";
import { FORMS, type Question } from "./questions.ts";

/** One try at the ui tool: the card, when it is one, and whether the tool showed it. */
export type Call = { readonly card: UiCard | null; readonly shown: boolean };

export type Verdict = { readonly measure: "card" | "valid" | "form" | "numbers" | "labels" | "title"; readonly pass: boolean; readonly why: string };

/** A clock time in minutes of the day; `half` when it could as well be twelve hours later. */
type Clock = { readonly minutes: number; readonly half: boolean };

type Found = { readonly clocks: readonly Clock[]; readonly numbers: readonly Written[] };

/** A number as it is written, and by how much its rounding can be off. */
type Written = { readonly value: number; readonly off: number };

const CLOCK = /\b(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\b\.?|\b(\d{1,2}):(\d{2})\b/gi;

const NUMBER = /\d[\d,]*(?:\.\d+)?(k\b)?/gi;

/** An answer's file, page and routine ids are not numbers it says. */
const IDS = new Set(["id", "src", "site", "routine", "url", "type"]);

function clockOf([, hour, minute = "0", half, plainHour = "", plainMinute = ""]: RegExpMatchArray): Clock {
  if (half === undefined) return { minutes: Number(plainHour) * 60 + Number(plainMinute), half: Number(plainHour) <= 12 };

  return { minutes: ((Number(hour) % 12) + (half.toLowerCase() === "p" ? 12 : 0)) * 60 + Number(minute), half: false };
}

function writtenOf([text, thousands]: RegExpMatchArray): Written {
  const digits = text.replaceAll(",", "").replace(/k$/i, "");
  const scale = thousands === undefined ? 1 : 1000;
  const decimals = digits.split(".")[1]?.length ?? 0;

  return { value: Number(digits) * scale, off: (0.5 * scale) / 10 ** decimals };
}

const inText = (text: string): Found => ({
  clocks: [...text.matchAll(CLOCK)].map(clockOf),
  numbers: [...text.replaceAll(CLOCK, " ").matchAll(NUMBER)].map(writtenOf)
});

/** How a value a chart draws may be rounded: to as many places as it was given with. */
const drawn = (value: number): Written => ({ value, off: 0.5 / 10 ** (String(value).split(".")[1]?.length ?? 0) });

type Leaves = { readonly words: readonly string[]; readonly values: readonly number[] };

const NONE: Leaves = { words: [], values: [] };

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- it walks any JSON, a card's or a fixture's.
function leavesOf(value: unknown, key = ""): Leaves {
  if (IDS.has(key)) return NONE;

  // oxlint-disable-next-line anti-slop/no-runtime-typeof -- as above.
  if (typeof value === "string") return { words: [value], values: [] };

  // oxlint-disable-next-line anti-slop/no-runtime-typeof -- as above.
  if (typeof value === "number") return { words: [], values: [value] };

  if (!(value instanceof Object)) return NONE;
  const inside = Object.entries(value).map(([name, each]) => leavesOf(each, Array.isArray(value) ? key : name));

  return { words: inside.flatMap(({ words }) => words), values: inside.flatMap(({ values }) => values) };
}

const near = ({ value, off }: Written, source: number) => Math.abs(value - source) <= off + 1e-9;

const sameTime = (said: Clock, source: Clock) => said.minutes % 1440 === source.minutes % 1440 || (said.half && said.minutes % 720 === source.minutes % 720);

const timeText = ({ minutes }: Clock) => `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;

/** The numbers and times a card says that its question's data does not hold. A series number is which one, and a page's height is no answer, so neither counts. */
export function invented(card: UiCard, { ask, data, also = [] }: Question): string[] {
  const source = leavesOf(data);
  const said = inText([ask, ...source.words].join("\n"));
  const hours = said.clocks.flatMap(({ minutes }) => [Math.floor(minutes / 60), Math.floor(minutes / 60) % 12 || 12]);
  const known = [...source.values, ...also, ...hours, ...said.numbers.map(({ value }) => value)];
  const sizes = known.map(Math.abs);

  const shown = shownIn(card.blocks);
  const charted = shown.filter(isChart).flatMap(({ series, marks = [] }) => [...series.flatMap(({ values }) => values), ...marks.map(({ y }) => y ?? null)]).filter((value) => value !== null);
  const stats = shown.flatMap((block) => (block.type === "stats" ? block.items : [])).flatMap(({ value }) => leavesOf(value).values);
  const words = inText(leavesOf(card).words.join("\n"));

  return [
    ...[...charted, ...stats].flatMap((value) => (known.some((each) => near(drawn(value), each)) ? [] : [String(value)])),
    ...words.numbers.flatMap((number) => (sizes.some((each) => near(number, each)) ? [] : [String(number.value)])),
    ...words.clocks.flatMap((clock) => (said.clocks.some((each) => sameTime(clock, each)) ? [] : [timeText(clock)]))
  ];
}

/** Whether a stat's number is one its stretch of the chart shows: a value there, or their mean or sum. */
function tied(stat: Stat, charts: readonly Chart[]): boolean {
  const said = inText(String(stat.value)).numbers;

  return charts.some(({ x, series }) => {
    const stretch = stretchOf(x, stat);

    if (stretch === null) return false;

    return series.some(({ values }) => {
      const inside = values.slice(stretch.from, stretch.to + 1).filter((value) => value !== null);
      const sum = inside.reduce((total, value) => total + value, 0);

      return said.every((number) => [...inside, sum, sum / inside.length].some((value) => near(number, Math.abs(value))));
    });
  });
}

/** What a card points at that is not there: an x label, or a number its stretch does not show. */
function loose({ blocks }: UiCard): string[] {
  const lost = misplaced(blocks);

  if (lost !== null) return [...lost.labels];
  const shown = shownIn(blocks);
  const charts = shown.filter(isChart).filter(({ series }) => series.length > 0);
  const stats = shown.flatMap((block) => (block.type === "stats" ? block.items : [])).filter(({ at, to }) => (at ?? to) !== undefined);

  return charts.length === 0 ? [] : stats.flatMap((stat) => (tied(stat, charts) ? [] : [`${stat.label} ${stat.value}`]));
}

const verdict = (measure: Verdict["measure"], pass: boolean, good: string, bad: string): Verdict => ({ measure, pass, why: pass ? good : bad });

const formsOf = ({ blocks }: UiCard) => Object.entries(FORMS).filter(([, has]) => has(blocks)).map(([form]) => form);

/** The card a run ends with. */
export const lastShown = (calls: readonly Call[]): UiCard | null => calls.filter(({ shown }) => shown).at(-1)?.card ?? null;

export function scoreCard(question: Question, calls: readonly Call[], answer: string): Verdict[] {
  const [first] = calls;

  if (question.forms.length === 0) return [verdict("card", first === undefined && question.answer.test(answer), "said in words", first ? "showed a card for a plain fact" : "did not answer")];

  if (first === undefined) return [verdict("card", false, "", "showed no card")];
  const card = lastShown(calls);
  const valid = verdict("valid", first.shown, "on the first call", card === null ? "never" : `after ${calls.length} calls`);

  if (card === null) return [valid];
  const forms = formsOf(card);
  const made = invented(card, question);
  const points = loose(first.card ?? card);
  const title = card.title ?? "";

  return [
    valid,
    verdict("form", question.forms.some((form) => forms.includes(form)), forms.join(", "), `wanted ${question.forms.join(" or ")}, got ${forms.join(", ") || card.blocks.map(({ type }) => type).join(", ")}`),
    verdict("numbers", made.length === 0, "all from the data", `not in the data: ${made.join(", ")}`),
    verdict("labels", points.length === 0, "all found", `not on the chart: ${points.join(", ")}`),
    verdict("title", question.answer.test(title) && title.trim().toLowerCase() !== question.ask.toLowerCase(), title, `no answer in "${title}"`)
  ];
}

type Colored = { readonly question: Question; readonly card: UiCard | null };

const colorOf = (card: UiCard) => card.color ?? "ink";

/** How a run used colour wrongly: one for every card, or clay for bad news or moss for good where the same subject's other news is not. */
export function colorFlags(results: readonly Colored[]): string[] {
  const cards = results.flatMap(({ question, card }) => (card === null ? [] : [{ question, color: colorOf(card) }]));
  const colors = new Set(cards.map(({ color }) => color));
  const all = cards.length > 1 && colors.size === 1 ? [`every card is ${[...colors].join("")}`] : [];

  const meant = cards.filter(({ question: { news }, color }) => {
    if (news === undefined || color !== (news.is === "bad" ? "clay" : "moss")) return false;

    return cards.some(({ question: { news: other }, color: otherColor }) => other?.subject === news.subject && other.is !== news.is && otherColor !== color);
  });

  return [...all, ...meant.map(({ question: { id, news }, color }) => `${id}: ${color} stands for ${news?.is ?? ""} news`)];
}
