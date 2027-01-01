import type { ReactNode } from "react";
import type { ShownBlock } from "../cards/contract";

/** A card's list: plain rows, or a rail when its items carry times or states. */

type Item = Extract<ShownBlock, { type: "list" }>["items"][number];

/** A clock time, "6:10", "2pm" or "14:00–15:30", in minutes of the day; null for any other words. */
export function minutesOf(meta: string | undefined): number | null {
  const [, hour = "", minute, half, endHalf] = /^(\d{1,2})(?::([0-5]\d))?\s*(am|pm)?(?:\s*[–—-]\s*\d{1,2}(?::[0-5]\d)?\s*(am|pm)?)?$/i.exec(meta?.trim() ?? "") ?? [];
  const meridiem = (half ?? endHalf)?.toLowerCase();

  if (hour === "" || (minute === undefined && meridiem === undefined) || Number(hour) > 24) return null;
  const hours = meridiem === undefined ? Number(hour) : (Number(hour) % 12) + (meridiem === "pm" ? 12 : 0);

  return hours * 60 + Number(minute ?? 0);
}

/** The room under a time, which grows with the wait until the next, so a day keeps its rhythm. One earlier on the clock is tomorrow's. */
export const roomAfter = (from: number, to: number) => Math.round(Math.min(40, 10 + Math.sqrt(waitOf(from, to)) * 1.5));

const waitOf = (from: number, to: number) => (to < from ? to + 24 * 60 - from : to - from);

/** Whether times read as a day's plan: each after the last, with at most one night between, which is shorter than a day's wait. Song lengths and a newest-first inbox go back instead. */
export function runsForward(times: ReadonlyArray<number | null>): boolean {
  const known = times.filter((time) => time !== null);
  const back = known.slice(1).flatMap((to, index) => (to < (known[index] ?? to) ? [waitOf(known[index] ?? to, to)] : []));

  return known.length > 1 && known.length === times.length && back.length <= 1 && back.every((wait) => wait <= 14 * 60);
}

type State = "done" | "now" | "alert" | "todo" | "dot";

/** What an item's tone says of it; with others done or under way, one without a tone is still to do. */
function stateOf({ tone }: Item, progress: boolean): State {
  if (tone === undefined) return progress ? "todo" : "dot";

  return ({ success: "done", info: "now", warning: "alert", error: "alert" } as const)[tone];
}

const SAID: Record<State, string> = { done: "Done: ", now: "Now: ", alert: "Attention: ", todo: "To do: ", dot: "" };

const GLYPH: Record<State, ReactNode> = {
  done: (
    <>
      <circle className="ui-glyph-done" cx="8" cy="10" r="6.5" />
      <path className="ui-glyph-tick" d="M5 10.2l2.1 2.1L11.2 8" />
    </>
  ),
  now: (
    <>
      <circle className="ui-glyph-pulse" cx="8" cy="10" r="5" />
      <circle className="ui-glyph-now" cx="8" cy="10" r="4" />
    </>
  ),
  alert: <circle className="ui-glyph-alert" cx="8" cy="10" r="4" />,
  todo: <circle className="ui-glyph-todo" cx="8" cy="10" r="4.5" />,
  dot: <circle className="ui-glyph-dot" cx="8" cy="10" r="2.5" />
};

export function ListBlock({ label, items }: { label: string | undefined; items: readonly Item[] }) {
  const times = items.map(({ meta }) => minutesOf(meta));
  const timed = runsForward(times);
  const list = timed || items.some(({ tone }) => tone !== undefined) ? <Rail items={items} times={timed ? times : null} /> : <Rows items={items} />;

  return label ? (
    <div className="ui-labelled">
      <p className="ui-block-label">{label}</p>
      {list}
    </div>
  ) : (
    list
  );
}

function Rows({ items }: { items: readonly Item[] }) {
  return (
    <ul className="ui-list">
      {items.map((item, index) => (
        <li key={index}>
          <span className="ui-list-title">{item.title}</span>
          <Aside item={item} />
        </li>
      ))}
    </ul>
  );
}

function Rail({ items, times }: { items: readonly Item[]; times: ReadonlyArray<number | null> | null }) {
  const progress = items.some(({ tone }) => tone === "success" || tone === "info");

  return (
    <ul className="ui-rail" data-times={times !== null}>
      {items.map((item, index) => {
        const next = items[index + 1];
        const from = times?.[index] ?? null;
        const to = times?.[index + 1] ?? null;

        return <Stop key={index} item={item} state={stateOf(item, progress)} next={next && stateOf(next, progress)} room={from === null || to === null ? undefined : roomAfter(from, to)} />;
      })}
    </ul>
  );
}

/** One item on the rail, which runs on to the `next`, with `room` under it. */
function Stop({ item, state, next, room }: { item: Item; state: State; next: State | undefined; room: number | undefined }) {
  return (
    <li data-state={state} data-tone={item.tone} data-next={next} style={{ paddingBottom: room }}>
      <span className="ui-glyph" aria-hidden="true">
        <svg viewBox="0 0 16 20">{GLYPH[state]}</svg>
      </span>
      <span className="ui-list-title">
        <span className="ui-said">{SAID[state]}</span>
        {item.title}
      </span>
      <Aside item={item} />
    </li>
  );
}

function Aside({ item: { meta, detail } }: { item: Item }) {
  return (
    <>
      {meta ? <span className="ui-list-meta quiet">{meta}</span> : null}
      {detail ? <span className="ui-detail">{detail}</span> : null}
    </>
  );
}
