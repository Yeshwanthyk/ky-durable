/** The numbers under a card's charts: how they are written, their ticks, and the room their words take. */

/** A currency goes before its number; any other unit after it. */
const CURRENCY = /^\s*[A-Z]{0,3}[$€£¥₹]\s*$/;

/** A value as the card writes it, "no data" for a missing one. */
export function format(value: number | null | undefined, unit = "", digits = 1): string {
  if (value === null || value === undefined) return "no data";
  const money = CURRENCY.test(unit);
  const cents = money && !Number.isInteger(value) && Math.abs(value) < 1000 ? 2 : 0;
  const size = Math.abs(value).toLocaleString(undefined, { minimumFractionDigits: cents, maximumFractionDigits: Math.max(cents, digits) });
  const sign = value < 0 && /[1-9]/.test(size) ? "−" : "";

  return money ? `${sign}${unit.trim()}${size}` : `${sign}${size}${unit}`;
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

/** How strong each part of a whole is drawn, in the card's one colour. */
const TINTS = [1, 0.62, 0.42, 0.29, 0.2, 0.13];

export const tint = (index: number) => TINTS[Math.min(index, TINTS.length - 1)] ?? 1;
