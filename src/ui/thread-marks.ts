import type { Turn } from "./conversation";
import { wallIn } from "./schedule";
import { dateWords, daysAgo, kyZone } from "./time";

/**
 * What sits above each turn of the thread: a day stamp where the day changes,
 * and a New divider above the first turn that landed since the user last saw
 * the chat. Turns that land while the chat is open are not news to them.
 */

export type Mark = { readonly day: string | null; readonly isNew: boolean };

/** When the chat was last seen, and when this visit opened it; null when its seen time is unknown. */
export type Visit = { readonly since: number; readonly opened: number } | null;

const time = (stamp: string | null) => (stamp === null ? Number.NaN : Date.parse(stamp));

const yearOf = (at: number) => wallIn(at, kyZone()).year;

/** A day in words: Today, Yesterday, or its date, with the year once it is not this one. */
export function dayWords(at: number, now: number): string {
  const days = daysAgo(at, now);

  if (days === 0) return "Today";

  if (days === 1) return "Yesterday";
  const year = yearOf(at) === yearOf(now) ? undefined : "numeric";

  return dateWords(at, { weekday: "short", month: "short", day: "numeric", year });
}

/** Whether a turn is news on this visit: it ended after the chat was last seen, and started before this visit. */
const landed = (turn: Turn, visit: Visit) => visit !== null && time(turn.endedAt) > visit.since && time(turn.startedAt) <= visit.opened;

/** The day stamp above a turn: its day, when it differs from the turn before's. */
function stamp(turn: Turn, before: Turn | undefined, now: number): string | null {
  const at = time(turn.startedAt);

  if (Number.isNaN(at)) return null;
  const last = time(before?.startedAt ?? null);

  return !Number.isNaN(last) && daysAgo(last, at) === 0 ? null : dayWords(at, now);
}

/** Where the news starts: the first turn that landed since the chat was last seen, or -1. */
export const firstNew = (turns: readonly Turn[], visit: Visit) => turns.findIndex((turn) => landed(turn, visit));

/**
 * How many of `count` turns fold behind "earlier turns": all but the last
 * `open`, but never the news at `news`, so its New divider shows.
 */
export const folded = (count: number, open: number, news: number) => Math.max(0, Math.min(count - open, news < 0 ? count : news));

/** The marks above each of `turns`, in order. */
export function marks(turns: readonly Turn[], visit: Visit, now: number): Mark[] {
  const first = firstNew(turns, visit);

  return turns.map((turn, index) => ({ day: stamp(turn, turns[index - 1], now), isNew: index === first }));
}
