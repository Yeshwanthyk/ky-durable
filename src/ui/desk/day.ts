import { DAY_REF } from "../../dreaming/contract";
import type { BriefFact, BriefItem, BriefView, DeskView } from "../../protocol";
import { sameDay } from "../schedule";

/** A thing in the user's day with a time. `lane` 1 is under the event it overlaps. */
export type Timed = {
  readonly id: string;
  readonly title: string;
  readonly detail: string;
  readonly from: number;
  readonly to: number;
  /** Its end is ky's guess, as its source gave none. */
  readonly open: boolean;
  readonly type: "event" | "drive" | "window";
  readonly usual: number | null;
  readonly lane: 0 | 1;
};

export type Overlap = { readonly first: Timed; readonly second: Timed; readonly from: number; readonly to: number };

const HOUR = 3_600_000;

const FREE_MS = 45 * 60_000;

/** How long an event with no end is drawn. */
const UNSAID_MS = 30 * 60_000;

export const dayBrief = (view: DeskView | null): BriefView | undefined => view?.briefs.find((brief) => brief.ref === DAY_REF);

function timedOf(item: BriefItem, index: number): Timed[] {
  const from = Date.parse(item.at ?? "");

  if (Number.isNaN(from)) return [];
  const to = Date.parse(item.end ?? "");
  const open = Number.isNaN(to) || to <= from;

  return [{ id: `${index}:${item.title}`, title: item.title, detail: item.detail ?? "", from, to: open ? from + UNSAID_MS : to, open, type: item.type ?? "event", usual: item.usual ?? null, lane: 0 }];
}

/** The items with a time, first to last. An event that starts before the one above it ends goes in the lane below. */
export function timedItems(items: readonly BriefItem[]): readonly Timed[] {
  let busy = Number.NEGATIVE_INFINITY;

  return items
    .flatMap(timedOf)
    .toSorted((a, b) => a.from - b.from || a.to - b.to)
    .map((each) => {
      if (each.type !== "event") return each;

      if (each.from < busy) return { ...each, lane: 1 as const };
      busy = each.to;

      return each;
    });
}

/** The first two events that want the same time. */
export function overlapOf(timed: readonly Timed[]): Overlap | null {
  const events = timed.filter(({ type }) => type === "event");

  for (const second of events) {
    const first = events.find((each) => each !== second && each.lane === 0 && second.lane === 1 && each.from <= second.from && each.to > second.from);

    if (first !== undefined) return { first, second, from: second.from, to: Math.min(first.to, second.to) };
  }

  return null;
}

/** The stretches of 45 minutes or more with nothing in them; a window leaves the user free. */
function freeIn(timed: readonly Timed[], from: number, to: number): ReadonlyArray<{ readonly from: number; readonly to: number }> {
  const free: Array<{ from: number; to: number }> = [];
  let at = from;

  for (const each of timed.filter(({ type }) => type !== "window")) {
    if (each.from - at >= FREE_MS) free.push({ from: at, to: each.from });
    at = Math.max(at, each.to);
  }

  return to - at >= FREE_MS ? [...free, { from: at, to }] : free;
}

export type Band = {
  readonly from: number;
  readonly to: number;
  readonly timed: readonly Timed[];
  readonly clash: Overlap | null;
  readonly free: ReturnType<typeof freeIn>;
};

const HOURS_AT_LEAST = 6;

function isToday(item: BriefItem, now: number, zone: string): boolean {
  const at = Date.parse(item.at ?? "");

  return !Number.isNaN(at) && sameDay(at, now, zone);
}

/** What is left of today, from this hour to the last thing's end; null when nothing is left. */
export function bandOf(items: readonly BriefItem[], now: number, zone: string): Band | null {
  const timed = timedItems(items.filter((item) => isToday(item, now, zone))).filter(({ to }) => to > now);
  const last = timed.reduce((end, each) => Math.max(end, each.to), 0);

  if (timed.length === 0) return null;

  const from = Math.floor(now / HOUR) * HOUR;
  const to = Math.max(from + HOURS_AT_LEAST * HOUR, Math.ceil(last / HOUR) * HOUR);

  return { from, to, timed, clash: overlapOf(timed), free: freeIn(timed, now, to) };
}

/** What is ahead after today: later days' items, and those with a day but no time. */
export const nextDays = (items: readonly BriefItem[], now: number, zone: string): readonly BriefItem[] =>
  items.filter((item) => {
    const at = Date.parse(item.at ?? "");

    return Number.isNaN(at) || (at > now && !sameDay(at, now, zone));
  });

const plain = (title: string) => title.trim().toLowerCase();

/** Whether the user already settled this clash today: a handled brief drew the same two events. */
export const settledClash = (clash: Overlap, briefs: readonly BriefView[]): BriefView | undefined =>
  briefs.find((brief) => brief.status === "done" && brief.answer !== null && [clash.first, clash.second].every(({ title }) => brief.items.some((item) => plain(item.title) === plain(title))));

/** What the look read of the user's messages, when it counted them. */
export const mailRead = (facts: readonly BriefFact[]): { readonly read: number; readonly kept: number } | null => {
  for (const { read, kept } of facts) {
    if (read !== undefined && kept !== undefined && read > 0) return { read, kept };
  }

  return null;
};

/** "3h 30", "45 min": how long, as short as it can be said. */
export function lengthOf(ms: number): string {
  const minutes = Math.round(ms / 60_000);

  if (minutes < 60) return `${minutes} min`;

  return minutes % 60 === 0 ? `${minutes / 60}h` : `${Math.floor(minutes / 60)}h ${minutes % 60}`;
}
