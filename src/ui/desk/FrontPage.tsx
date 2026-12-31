import { type ReactNode, type RefObject, useLayoutEffect, useRef } from "react";
import type { BriefFact, BriefItem, BriefView } from "../../protocol";
import { sameDay } from "../schedule";
import { clockWords, dateWords, kyZone } from "../time";
import { lengthOf, mailRead, nextDays, type Timed, timedItems } from "./day";
import { spring } from "./motion";

/** The day's name across the top, with the date, what waits and `children` beside it. */
export function Masthead({ now, heading, standing, menu, children }: {
  readonly now: number;
  readonly heading: RefObject<HTMLHeadingElement | null>;
  readonly standing: string;
  readonly menu: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <header className="artifacts-head mast">
      {menu}
      <h1 ref={heading} tabIndex={-1}>
        {dateWords(now, { weekday: "long" })}
      </h1>
      <div className="mast-side">
        <b>{dateWords(now, { month: "long", day: "numeric" })}</b>
        <p className="desk-count" aria-live="polite">
          {standing}
        </p>
        {children}
      </div>
    </header>
  );
}

/** When ky wrote it: today's by the clock, and one from before midnight as yesterday's. */
const writtenAt = (at: number, now: number) => `ky, ${sameDay(at, now, kyZone()) ? "" : "yesterday "}${clockWords(at)}`;

/** The day in ky's own words. `quiet` while nothing waits: then it is the page's biggest line. */
export function Standing({ day, now, quiet }: { readonly day: BriefView; readonly now: number; readonly quiet: boolean }) {
  return (
    <section className="standing" aria-label="Your day" data-quiet={quiet || undefined}>
      <p className="standing-by">{writtenAt(day.at, now)}</p>
      <h2>{day.title}</h2>
      {day.body === "" ? null : <p>{day.body}</p>}
    </section>
  );
}

/** A clock's figures and its AM or PM, which are set smaller. */
function BigClock({ time }: { readonly time: number }) {
  const [figures, half] = clockWords(time).split(/\s/);

  return (
    <p className="tile-figure">
      {figures}
      {half === undefined ? null : <small>{half}</small>}
    </p>
  );
}

function LeaveTile({ drive }: { readonly drive: Timed }) {
  const minutes = Math.round((drive.to - drive.from) / 60_000);
  const usual = drive.usual ?? minutes;
  const slower = minutes - usual;
  const most = Math.max(minutes, usual);

  return (
    <section className="tile" data-tone={slower > 0 ? "risk" : undefined} aria-label="Leave by">
      <h2>Leave by</h2>
      <BigClock time={drive.from} />
      <p>
        {drive.title}.{slower > 0 ? <b> {slower} min slower than usual.</b> : null}
      </p>
      {drive.usual === null ? null : (
        <div className="tile-bars">
          <span>today</span>
          <i data-today style={{ width: `${(minutes / most) * 100}%` }} />
          <b>{minutes}</b>
          <span>usual</span>
          <i style={{ width: `${(usual / most) * 100}%` }} />
          <b>{usual}</b>
        </div>
      )}
    </section>
  );
}

function NextTile({ next, now }: { readonly next: Timed; readonly now: number }) {
  return (
    <section className="tile" aria-label="Next">
      <h2>Next</h2>
      <BigClock time={next.from} />
      <p>
        <b>{next.title}</b>, in {lengthOf(next.from - now)}
      </p>
    </section>
  );
}

/** More than this and the dots say no more than the number. */
const DOTS = 120;

function MailTile({ read, kept }: { readonly read: number; readonly kept: number }) {
  return (
    <section className="tile" aria-label="Mail ky read">
      <h2>Mail ky read</h2>
      <p className="tile-figure">
        {read - kept}
        <small>of {read}</small>
      </p>
      <p>
        needed nothing from you.{kept === 0 ? null : <b> {kept} did.</b>}
      </p>
      {read > DOTS ? null : (
        <div className="tile-dots" aria-hidden="true">
          {Array.from({ length: read }, (_, index) => (
            <i key={index} data-kept={index < kept || undefined} />
          ))}
        </div>
      )}
    </section>
  );
}

/** When the user must leave, or what is next; and what came of their mail. Only what the look found out. */
export function Tiles({ day, now }: { readonly day: BriefView; readonly now: number }) {
  const ahead = timedItems(day.items).filter(({ from }) => from > now && sameDay(from, now, kyZone()));
  const drive = ahead.find(({ type }) => type === "drive");
  const next = ahead.find(({ type }) => type === "event");
  const mail = mailRead(day.facts);

  if (drive === undefined && next === undefined && mail === null) return null;

  return (
    <div className="tiles" data-piece>
      {drive === undefined ? next === undefined ? null : <NextTile next={next} now={now} /> : <LeaveTile drive={drive} />}
      {mail === null ? null : <MailTile {...mail} />}
    </div>
  );
}

function dayOf(item: BriefItem): ReactNode {
  const at = Date.parse(item.at ?? "");

  if (Number.isNaN(at)) return item.meta;

  return (
    <>
      {dateWords(at, { weekday: "short" })} <span>{clockWords(at)}</span>
    </>
  );
}

export function NextDays({ day, now }: { readonly day: BriefView; readonly now: number }) {
  const items = nextDays(day.items, now, kyZone());

  if (items.length === 0) return null;

  return (
    <section className="feed-group" aria-label="Next days" data-piece>
      <h2 className="feed-head">Next days</h2>
      <ul className="next-days">
        {items.map((item, index) => (
          <li key={`${item.title}-${index}`}>
            <span className="next-day">{dayOf(item)}</span>
            <span>
              {item.title}
              {item.detail ? <small>{item.detail}</small> : null}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What the look read, source by source; one it couldn't read stands out. */
export function ReadLine({ facts }: { readonly facts: readonly BriefFact[] }) {
  if (facts.length === 0) return null;

  return (
    <p className="read-line" aria-label="What ky read" data-piece>
      {facts.map(({ label, value, tone }, index) => (
        <span key={`${label}-${index}`} data-tone={tone}>
          <b>{label}</b> {value}
        </span>
      ))}
    </p>
  );
}

type Place = { readonly left: number; readonly top: number; readonly width: number };

/** When what the page shows changes (`shown`), every piece springs from where it was to its new place. */
export function useSettling(shown: string) {
  const page = useRef<HTMLDivElement>(null);
  const places = useRef<ReadonlyMap<HTMLElement, Place>>(new Map());
  const drawn = useRef(shown);

  useLayoutEffect(() => {
    const before = places.current;
    const moved = drawn.current !== shown;
    const pieces = [...(page.current?.querySelectorAll<HTMLElement>("[data-piece]") ?? [])];
    // Offsets, not rects: they are where a piece belongs even while it is still moving there.
    places.current = new Map(pieces.map((piece) => [piece, { left: piece.offsetLeft, top: piece.offsetTop, width: piece.offsetWidth }]));
    drawn.current = shown;

    if (!moved) return;

    for (const [piece, place] of places.current) {
      const was = before.get(piece);

      if (was !== undefined) settleFrom(piece, was, place);
    }
  });

  return page;
}

function settleFrom(piece: HTMLElement, was: Place, place: Place): void {
  // A piece that also changed its width, as the next story does when it leads, fades in as it arrives.
  const grew = Math.abs(was.width - place.width) > 8;

  if (Math.abs(was.left - place.left) + Math.abs(was.top - place.top) < 1 && !grew) return;

  spring({
    on: piece,
    from: [was.left - place.left, was.top - place.top, grew ? 0.2 : 1],
    to: [0, 0, 1],
    omega: 12,
    zeta: 0.72,
    near: 0.3,
    draw: ([x, y, shown], settled) => {
      piece.style.translate = settled ? "" : `${x.toFixed(1)}px ${y.toFixed(1)}px`;
      piece.style.opacity = settled ? "" : String(Math.min(1, Math.max(0, shown)));
    }
  });
}
