import type { Chart } from "../../cards/contract";

/** The numbers under a card's charts: how they are written, their ticks, and the room their words take. */

/** A currency goes before its number; any other unit after it. */
const CURRENCY = /^\s*[A-Z]{0,3}[$€£¥₹]\s*$/;

/** A number without the noise sums leave at its end: 0.3, not 0.30000000000000004. */
export const exact = (value: number) => Number(value.toPrecision(14));

/** A value as the card writes it, "no data" for a missing one. One too small for its decimals takes more, so only zero reads as 0. */
export function format(value: number | null | undefined, unit = "", digits = 1): string {
  if (value === null || value === undefined) return "no data";
  const money = CURRENCY.test(unit);
  const known = exact(value);
  const size = Math.abs(known);
  const cents = money && !Number.isInteger(known) ? 2 : 0;
  const places = Math.max(cents, digits);
  const tiny = size > 0 && size < 0.5 / 10 ** places;
  const text = size.toLocaleString(undefined, tiny ? { maximumSignificantDigits: 2 } : { minimumFractionDigits: cents, maximumFractionDigits: places });
  const sign = known < 0 ? "−" : "";

  return money ? `${sign}${unit.trim()}${text}` : `${sign}${text}${unit}`;
}

/** A unit too long to write after every number of a chart: the chart's label says it once, and a reading in full. */
const isLong = (unit: string) => unit.trim().length > 6;

/** What the numbers drawn on a chart end with. */
export const shortUnit = ({ unit = "" }: Chart) => (isLong(unit) ? "" : unit);

/** A chart's label, with its unit when its numbers leave that out. */
export function labelOf({ label = "", unit = "" }: Chart): string {
  if (!isLong(unit) || label.toLowerCase().includes(unit.trim().toLowerCase())) return label;

  return label === "" ? unit.trim() : `${label} · ${unit.trim()}`;
}

/** Whether words hold a number, "$1,800" or "1.8k". */
const holds = (text: string, value: number) =>
  [...text.replaceAll(",", "").matchAll(/(\d+(?:\.\d+)?)(k\b)?/gi)].some(([, number, thousands]) => Number(number) * (thousands === undefined ? 1 : 1000) === Math.abs(value));

/** A level's name and its value, once if the name holds it; a long name is cut, never the value. */
export function levelText({ label, y }: { readonly label: string; readonly y: number }, unit: string, digits: number, width: number, scale: number): string {
  if (holds(label, y)) return fitted(label, width, scale);
  const value = format(y, unit, digits);

  return `${fitted(label, width - widthOf(` ${value}`, scale), scale)} ${value}`.trim();
}

/** The nearest of 1, 2 and 5 (times a power of ten) to `raw`. */
function niceStep(raw: number): number {
  const power = 10 ** Math.floor(Math.log10(raw));
  const nice = [1, 2, 5, 10].toSorted((a, b) => Math.abs(Math.log(raw / power / a)) - Math.abs(Math.log(raw / power / b)));

  return power * (nice[0] ?? 1);
}

export type Ticks = { readonly at: readonly number[]; /** Decimals a tick needs to differ from the next. */ readonly digits: number };

/** Round values between two others, about three steps apart. */
export function ticksIn(low: number, high: number): Ticks {
  const step = niceStep((high - low) / 3);
  const first = Math.ceil(low / step - 1e-9);
  const count = Math.max(0, Math.floor(high / step + 1e-9) - first + 1);

  return { at: Array.from({ length: count }, (_, index) => (first + index) * step), digits: Math.min(20, Math.max(0, -Math.floor(Math.log10(step) + 1e-9))) };
}

/** About how wide a character draws at the charts' text size. */
function wide(char: string): number {
  if (char > "⺀") return 12;

  if (/[%@MW]/.test(char)) return 10.5;

  return /[A-Z\d]/.test(char) ? 7.4 : 6.4;
}

/** About how wide words draw at the charts' text size. */
export const widthOf = (text: string, scale: number) => Array.from(text).reduce((sum, char) => sum + wide(char), 0) * scale;

/** Words cut to a width, with an ellipsis. */
export function fitted(text: string, width: number, scale: number): string {
  if (widthOf(text, scale) <= width) return text;
  const chars = Array.from(text);
  const most = chars.findIndex((_, index) => widthOf(chars.slice(0, index + 1).join(""), scale) > width - 7 * scale);

  return `${chars.slice(0, Math.max(1, most)).join("").trimEnd()}…`;
}

/** A name over something, from `x0` to `x1`, in row `row` of `stackNames`. */
export type Name = { readonly x0: number; readonly x1: number; readonly row: number };

/** Two names this near or nearer would read as one, so the second takes the next row. */
const APART = 18;

/** Puts each name in the first row with room for it. They come in order of where they are; the answer is in the same order. */
export function stackNames(places: ReadonlyArray<readonly [x0: number, x1: number]>): Name[] {
  const names: Name[] = [];

  for (const [x0, x1] of places) {
    const taken = new Set(names.flatMap((name) => (x0 < name.x1 + APART && x1 > name.x0 - APART ? [name.row] : [])));
    let row = 0;

    while (taken.has(row)) row++;
    names.push({ x0, x1, row });
  }

  return names;
}

/** How strong part `index` of `count` is drawn, in the card's one colour: even steps down, and past five parts strong and faint by turns, so two that touch stay apart. */
export function tint(index: number, count: number): number {
  const step = count <= 5 ? index : index % 2 === 0 ? index / 2 : Math.ceil(count / 2) + (index - 1) / 2;

  return 1 - step * Math.min(0.38, 0.8 / Math.max(1, count - 1));
}
