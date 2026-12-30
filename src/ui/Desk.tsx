import { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { BriefAction, BriefVerdict, DeskView } from "../protocol";
import { Button } from "./kit/Button";
import { WorkRow } from "./kit/WorkRow";
import { clockWords, day } from "./time";

type DeskActions = {
  /** Whether the socket is open: the Desk reads when it opens, and again on each reconnect. */
  readonly open: boolean;
  /** Live Desk snapshot pushed by the server on connect and whenever briefs change. */
  readonly live?: DeskView | null;
  readonly onView: () => Promise<DeskView>;
  /** Keep or discard what ky started; resolves with the Desk again, or `{ refused }`. */
  readonly onJudge: (start: string, verdict: "kept" | "discarded") => Promise<DeskView | { readonly refused: string }>;
  /** Handle a Desk brief (mark done, pick an option, or undo a plain Done); resolves with the Desk again, or `{ refused }`. */
  readonly onAct: (brief: string, action: BriefAction, choice?: string, reply?: string) => Promise<DeskView | { readonly refused: string }>;
  /** Rate a Desk brief as useful or noise, with an optional note, or take the rating back with null; resolves with the Desk again, or `{ refused }`. */
  readonly onRate: (brief: string, verdict: BriefVerdict | null, note?: string) => Promise<DeskView | { readonly refused: string }>;
  /** Run a look immediately on demand; resolves with the refreshed Desk. */
  readonly onLookNow?: () => Promise<DeskView>;
};

/** What Activity › Desk reads and does; provided around the panel. */
export const DeskContext = createContext<DeskActions>({
  open: false,
  onView: () => Promise.reject(new Error("Not connected.")),
  onJudge: () => Promise.reject(new Error("Not connected.")),
  onAct: () => Promise.reject(new Error("Not connected.")),
  onRate: () => Promise.reject(new Error("Not connected."))
});

export const openBriefCount = (view: DeskView | null | undefined): number =>
  view?.briefs.filter((brief) => brief.status === "open").length ?? 0;

/** How an item stands, when that says more than its glyph: one simply open has no word. */
const STATE_WORD = new Map([
  ["doing", "Doing"],
  ["waiting", "Waiting"]
]);

function standing({ state, by }: DeskView["map"][number]): string | undefined {
  const parts = [STATE_WORD.get(state), by === "" ? undefined : `by ${by.slice(0, 10)}`].filter((part) => part !== undefined);

  return parts.length === 0 ? undefined : parts.join(" · ");
}

// What ky is keeping track of between looks: the work map, what it started on its own (each kept or discarded once),
// what arrived since, and the extra looks it spent today against the pace's budget. Hidden while all of it is empty.
// A page that already read the Desk passes it in as `view`, so the two draw one read instead of asking twice.
export function Desk({ now, onOpen, view: given, onJudge: judged }: {
  now: number;
  onOpen: (session: string) => void;
  /** The page's own Desk read, when it has one: then Desk fetches nothing. */
  view?: DeskView | null;
  /** How the page takes a start's keep or discard; without it, Desk updates itself. */
  onJudge?: (start: string, verdict: "kept" | "discarded") => void;
}) {
  const actions = useContext(DeskContext);
  const [own, setOwn] = useState<DeskView | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const view = given === undefined ? own : given;
  const load = useCallback(() => actions.onView().then(setOwn, () => undefined), [actions]);

  useEffect(() => {
    if (given === undefined && actions.open) void load();
  }, [given, actions.open, load]);

  if (view === null || (view.map.length === 0 && view.starts.length === 0 && view.events.length === 0 && view.next === null)) return null;

  const judge = (start: string, verdict: "kept" | "discarded") => {
    setRefusal(null);

    if (given !== undefined) {
      judged?.(start, verdict);

      return;
    }

    void actions.onJudge(start, verdict).then((answer) => ("refused" in answer ? setRefusal(answer.refused) : setOwn(answer)), (error: Error) => setRefusal(error.message));
  };

  return (
    <section className="feed-group desk" aria-label="Keeping track">
      <h3 className="feed-head">
        Keeping track
        {/* The tally sits apart at the row's end, so it takes no separator. */}
        {view.extra.most > 0 ? (
          <span className="ledger-tally">
            {view.extra.used}/{view.extra.most} extra looks today
          </span>
        ) : null}
      </h3>
      {view.next === null ? null : (
        <p className="ledger-reason" aria-label="Next look">
          Next look {clockWords(view.next.at)}: {view.next.why}
        </p>
      )}
      <ul className="kit-rows">
        {view.starts.map((start) => (
          <WorkRow
            key={start.id}
            status={start.verdict === null ? "needs" : "done"}
            label={`Started: ${start.title}`}
            title={
              <button type="button" onClick={() => onOpen(start.session)}>
                {start.title}
              </button>
            }
            meta={`Started on its own · ${day(start.at, now)}`}
            trailing={
              start.verdict === null ? (
                <>
                  <Button size={28} aria-label={`Keep: ${start.title}`} onClick={() => judge(start.id, "kept")}>
                    Keep
                  </Button>
                  <Button size={28} variant="quiet" aria-label={`Discard: ${start.title}`} onClick={() => judge(start.id, "discarded")}>
                    Discard
                  </Button>
                </>
              ) : start.verdict === "kept" ? (
                "Kept"
              ) : (
                "Discarded"
              )
            }
          />
        ))}
        {view.map.map((item) => (
          <WorkRow
            key={item.id}
            status={item.state === "doing" ? "working" : "open"}
            label={item.title}
            title={item.title}
            meta={item.next === "" ? undefined : `Next: ${item.next}`}
            trailing={standing(item)}
          />
        ))}
        {view.events.map((event) => (
          <WorkRow
            key={event.id}
            status={event.look === null ? "open" : "done"}
            label={event.line}
            title={event.line}
            meta={event.look === null ? "Waiting for the next look" : "Seen by a look"}
          />
        ))}
      </ul>
      {refusal === null ? null : (
        <p className="ledger-refusal" role="status">
          {refusal}
        </p>
      )}
    </section>
  );
}
