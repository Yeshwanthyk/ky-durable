import { useSyncExternalStore } from "react";
import { BROWSER_ZONE, clockIn, wallIn } from "./schedule";

// Every time on the page is read in ky's zone, as its routines and looks are, not in the zone of the browser at hand.
let zone = BROWSER_ZONE;

const listeners = new Set<() => void>();

/** Whether Intl can write a time in `name`: a browser may not know every zone the server does. */
function known(name: string): boolean {
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: name });

    return true;
  } catch {
    return false;
  }
}

/** ky's zone, as Settings › Proactivity has it; the browser's while ky has none. */
export function setZone(name: string | null): void {
  const next = name !== null && known(name) ? name : BROWSER_ZONE;

  if (next === zone) return;
  zone = next;

  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);

  return () => listeners.delete(listener);
}

/** ky's zone, outside a component. */
export const kyZone = () => zone;

/** ky's zone; what reads it draws again when it changes, and so do the times drawn under it. */
export const useZone = (): string => useSyncExternalStore(subscribe, kyZone, kyZone);

/** How long ago, compact: now, 5m, 3h, 2d. */
export function ago(time: number, now: number): string {
  const seconds = Math.max(0, Math.round((now - time) / 1000));

  if (seconds < 60) return "now";
  const minutes = Math.round(seconds / 60);

  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);

  if (hours < 24) return `${hours}h`;

  return `${Math.round(hours / 24)}d`;
}

/** A clock time in ky's zone, like 2:32 PM. */
export const clockWords = (time: number): string => clockIn(time, zone);

/** A date in ky's zone, in the parts asked for. */
export const dateWords = (time: number, parts: Intl.DateTimeFormatOptions): string => new Date(time).toLocaleDateString(undefined, { ...parts, timeZone: zone });

/** How many days before `now` a time falls on ky's calendar: 0 today, 1 yesterday. */
export function daysAgo(time: number, now: number): number {
  const [then, today] = [wallIn(time, zone), wallIn(now, zone)];

  return Math.round((Date.UTC(today.year, today.month - 1, today.day) - Date.UTC(then.year, then.month - 1, then.day)) / 86_400_000);
}

/** The day a time falls on, for grouping a feed: Today, Yesterday, Monday, or Sep 28. */
export function day(time: number, now: number): string {
  const days = daysAgo(time, now);

  if (days <= 0) return "Today";

  if (days === 1) return "Yesterday";

  return dateWords(time, days < 7 ? { weekday: "long" } : { month: "short", day: "numeric" });
}

/** Items under the day `at` puts each on, in the order given: a list sorted newest first stays so. */
export function byDay<T>(items: readonly T[], at: (item: T) => number, now: number): [label: string, items: T[]][] {
  const groups = new Map<string, T[]>();

  for (const item of items) {
    const label = day(at(item), now);
    const group = groups.get(label);

    if (group === undefined) groups.set(label, [item]);
    else group.push(item);
  }

  return [...groups];
}
