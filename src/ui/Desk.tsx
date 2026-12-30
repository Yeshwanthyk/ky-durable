import { createContext, type RefObject, useCallback, useContext, useEffect, useRef, useState } from "react";
import { mapRef } from "../dreaming/contract";
import type { BriefAction, BriefVerdict, BriefView, DeskView, TrackAction } from "../protocol";
import { BriefActions, BriefDetail, BriefFacts, type OnAct, Receipt, ReceiptRow, ReasonsContext, useNextRow } from "./desk/BriefStage";
import { Button } from "./kit/Button";
import { WorkRow } from "./kit/WorkRow";
import { MAIN_SESSION } from "./open-chat";
import { day, daysAgo } from "./time";

type DeskActions = {
  /** Whether the socket is open: the Desk reads when it opens, and again on each reconnect. */
  readonly open: boolean;
  /** Live Desk snapshot pushed by the server on connect and whenever briefs change. */
  readonly live?: DeskView | null;
  readonly onView: () => Promise<DeskView>;
  /** Keep or discard what ky started; resolves with the Desk again, or `{ refused }`. */
  readonly onJudge: (start: string, verdict: "kept" | "discarded") => Promise<DeskView | { readonly refused: string }>;
  /** Clear something ky keeps track of, or put it back; resolves with the Desk again, or `{ refused }`. */
  readonly onTrack: (item: number, action: TrackAction) => Promise<DeskView | { readonly refused: string }>;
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
  onTrack: () => Promise.reject(new Error("Not connected.")),
  onAct: () => Promise.reject(new Error("Not connected.")),
  onRate: () => Promise.reject(new Error("Not connected."))
});

export const openBriefCount = (view: DeskView | null | undefined): number =>
  view?.briefs.filter((brief) => brief.status === "open").length ?? 0;

type Item = DeskView["map"][number];

type Start = DeskView["starts"][number];

/** The question each tracked item waits on, by item: an open decision on the item's own ref. The rest are ordinary briefs. */
export function questionsOf(view: DeskView | null): ReadonlyMap<number, BriefView> {
  const found = new Map<number, BriefView>();

  for (const { id } of view?.map ?? []) {
    const question = view?.briefs.find((brief) => brief.status === "open" && brief.kind === "decision" && brief.ref === mapRef(id));

    if (question !== undefined) found.set(id, question);
  }

  return found;
}

/** What the user last answered about an item, until ky has moved it since. */
function saidOf(item: Item, briefs: DeskView["briefs"]): string | undefined {
  const answered = briefs.filter((brief) => brief.ref === mapRef(item.id) && brief.status === "done" && brief.answer !== null && brief.at >= item.updated_at);

  return answered.toSorted((a, b) => b.at - a.at)[0]?.answer ?? undefined;
}

/** "2027-01-14" as Thu, Jan 14: a day of the user's calendar, the same in every zone. Anything else stays as written. */
function byWords(by: string): string {
  const date = new Date(`${by.slice(0, 10)}T00:00:00Z`);

  return Number.isNaN(date.getTime()) ? by : date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
}

const QUIET_DAYS = 7;

function itemMeta(item: Item, said: string | undefined, now: number): string | undefined {
  const quiet = daysAgo(item.updated_at, now);
  const next = item.next === "" ? undefined : `Next: ${item.next}`;

  const parts = [
    said === undefined ? next : `You said: ${said}`,
    item.by === "" ? undefined : `by ${byWords(item.by)}`,
    quiet < QUIET_DAYS ? undefined : `quiet for ${quiet} days`
  ].filter((part) => part !== undefined);

  return parts.length === 0 ? undefined : parts.join(" · ");
}

/** What the user just did to a row, which shows its receipt in the row's place for a few seconds. */
type Left =
  | { readonly kind: "cleared"; readonly item: Item; readonly index: number }
  | { readonly kind: "sent"; readonly brief: BriefView; readonly answer: string }
  | { readonly kind: "later" | "rated"; readonly brief: BriefView };

type Row = { readonly id: string; readonly item: Item; readonly question?: BriefView; readonly left?: Left };

/** The tracked items as they are drawn: what asks first, and a cleared one's receipt where its row was. */
function rowsOf(view: DeskView, lefts: ReadonlyMap<number, Left>): readonly Row[] {
  const questions = questionsOf(view);

  const rows = view.map.map((item): Row => {
    const question = questions.get(item.id);
    const left = lefts.get(item.id);

    // Kept from before ky took it: it draws once the question is gone, so the row never blinks between.
    return question === undefined && left !== undefined && left.kind !== "cleared" ? { id: `${item.id}:left`, item, left } : { id: String(item.id), item, question };
  });

  const asks = (row: Row) => row.question !== undefined || row.left !== undefined;
  const shown = [...rows.filter(asks), ...rows.filter((row) => !asks(row))];
  const cleared = [...lefts.values()].filter((left) => left.kind === "cleared").filter(({ item }) => !view.map.some(({ id }) => id === item.id));

  for (const left of cleared.toSorted((a, b) => a.index - b.index)) shown.splice(left.index, 0, { id: `${left.item.id}:left`, item: left.item, left });

  return shown;
}

function StartRow({ start, now, busy, onOpen, onJudge }: {
  readonly start: Start;
  readonly now: number;
  readonly busy: boolean;
  readonly onOpen: (session: string) => void;
  readonly onJudge: (verdict: "kept" | "discarded") => void;
}) {
  const verdict =
    start.verdict === null ? (
      <>
        <Button size={28} disabled={busy} aria-label={`Keep: ${start.title}`} onClick={() => onJudge("kept")}>
          Keep
        </Button>
        <Button size={28} disabled={busy} variant="quiet" aria-label={`Discard: ${start.title}`} onClick={() => onJudge("discarded")}>
          Discard
        </Button>
      </>
    ) : start.verdict === "kept" ? (
      "Kept"
    ) : (
      "Discarded"
    );

  return (
    <WorkRow
      status={start.verdict === null ? "needs" : "done"}
      label={`Started: ${start.title}`}
      title={
        <button type="button" onClick={() => onOpen(start.session)}>
          {start.title}
        </button>
      }
      meta={`Started on its own · ${day(start.at, now)}`}
      trailing={verdict}
    />
  );
}

/** A tracked item: its next step or, when it waits on the user, the question, answered here. */
function ItemRow({ item, question, meta, busy, connected, initialBrief, onClear, onAct, onThumb, onOpen }: {
  readonly item: Item;
  readonly question: BriefView | undefined;
  readonly meta: string | undefined;
  readonly busy: boolean;
  readonly connected: boolean;
  readonly initialBrief: string;
  readonly onClear: () => void;
  readonly onAct: (question: BriefView, ...what: Parameters<OnAct>) => ReturnType<OnAct>;
  readonly onThumb: (question: BriefView, verdict: BriefVerdict) => void;
  readonly onOpen: (session: string) => void;
}) {
  const [open, setOpen] = useState(() => question !== undefined && question.id === initialBrief);

  const clear = (
    <Button size={28} variant="quiet" disabled={busy || !connected} aria-label={`Clear: ${item.title}`} onClick={onClear}>
      Clear
    </Button>
  );

  if (question === undefined) return <WorkRow status={item.state === "doing" ? "working" : "open"} label={item.title} title={item.title} meta={meta} trailing={clear} />;

  return (
    <WorkRow
      status="needs"
      label={item.title}
      title={item.title}
      meta={
        <>
          <span className="track-ask">{question.title}</span>
          {question.subtitle}
        </>
      }
      below={
        <>
          <BriefFacts facts={question.facts} />
          {open ? <BriefDetail brief={question} /> : null}
          <BriefActions
            tracked
            brief={question}
            busy={busy}
            connected={connected}
            open={open}
            onToggle={() => setOpen(!open)}
            onAct={(...what) => onAct(question, ...what)}
            onClear={(verdict) => onThumb(question, verdict)}
            onOpenSession={onOpen}
          />
        </>
      }
      trailing={clear}
    />
  );
}

/** The Desk as drawn: the page's read when it has one, or this one's own. */
function useView(given: DeskView | null | undefined) {
  const actions = useContext(DeskContext);
  const [own, setOwn] = useState<DeskView | null>(null);
  const load = useCallback(() => actions.onView().then(setOwn, () => undefined), [actions]);

  useEffect(() => {
    if (given === undefined && actions.open) void load();
  }, [given, actions.open, load]);

  // What changes while the Desk is open arrives with the socket's push.
  useEffect(() => {
    if (actions.live) setOwn(actions.live);
  }, [actions.live]);

  return [given === undefined ? own : given, setOwn] as const;
}

/** What the user does in Keeping track, and the receipt each leaves in its row's place. */
function useTracking(onView: (view: DeskView) => void) {
  const actions = useContext(DeskContext);
  const { setReason } = useContext(ReasonsContext);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [lefts, setLefts] = useState<ReadonlyMap<number, Left>>(new Map());

  const leave = (item: number, left: Left) => setLefts((current) => new Map(current).set(item, left));
  const drop = (item: number) => setLefts((current) => new Map([...current].filter(([id]) => id !== item)));

  /** Resolves with why ky didn't take it, or null. */
  const run = async (asked: Promise<DeskView | { readonly refused: string }>): Promise<string | null> => {
    setBusy(true);
    setRefusal(null);
    const answer = await asked.catch((error: Error) => ({ refused: error.message }));
    setBusy(false);

    if ("refused" in answer) return answer.refused;
    onView(answer);

    return null;
  };

  /** The receipt is kept first, and taken back when ky refuses. */
  const settle = async (item: number, left: Left, asked: Promise<DeskView | { readonly refused: string }>) => {
    leave(item, left);
    const refused = await run(asked);

    if (refused !== null) drop(item);

    return refused;
  };

  return {
    busy,
    refusal,
    lefts,
    judge: async (start: string, verdict: "kept" | "discarded") => setRefusal(await run(actions.onJudge(start, verdict))),
    clear: async (item: Item, index: number) => setRefusal(await settle(item.id, { kind: "cleared", item, index }, actions.onTrack(item.id, "clear"))),
    act: async (item: Item, brief: BriefView, ...[action, choice, reply]: Parameters<OnAct>) => {
      const left: Left = action === "done" ? { kind: "later", brief } : { kind: "sent", brief, answer: choice ?? reply ?? "" };
      const refused = await settle(item.id, left, actions.onAct(brief.id, action, choice, reply));

      // Words the user typed say it themselves, where they are kept.
      if (action !== "pick" || choice !== undefined) setRefusal(refused);

      return refused;
    },
    thumb: async (item: Item, brief: BriefView, verdict: BriefVerdict) => {
      setReason(brief.id, verdict === "noise" ? "" : null);
      const rated = actions.onRate(brief.id, verdict).then((answer) => ("refused" in answer ? answer : actions.onAct(brief.id, "done")));
      const refused = await settle(item.id, { kind: "rated", brief }, rated);

      if (refused !== null) setReason(brief.id, null);
      setRefusal(refused);
    },
    rate: async (brief: BriefView, verdict: BriefVerdict | null, note?: string) => {
      const refused = await run(actions.onRate(brief.id, verdict, note));
      setRefusal(refused);

      return refused === null;
    },
    undo: async (item: Item, left: Left) => {
      const undone =
        left.kind === "cleared"
          ? actions.onTrack(item.id, "undo")
          : actions.onAct(left.brief.id, "undo").then((answer) => ("refused" in answer || left.kind !== "rated" ? answer : actions.onRate(left.brief.id, null)));

      const refused = await run(undone);
      setRefusal(refused);

      if (refused !== null) return;
      drop(item.id);

      if (left.kind === "rated") setReason(left.brief.id, null);
    },
    gone: (item: Item, left: Left) => {
      drop(item.id);

      if (left.kind === "rated") setReason(left.brief.id, null);
    }
  };
}

type Tracking = ReturnType<typeof useTracking>;

/** The receipt in a row's place: undone here, or, for an answer that went to a chat, followed there. */
function LeftRow({ item, left, briefs, tracking, onLeaving, onOpen }: {
  readonly item: Item;
  readonly left: Left;
  readonly briefs: DeskView["briefs"];
  readonly tracking: Tracking;
  /** The row is about to go or change: the keyboard's place is kept. */
  readonly onLeaving: () => void;
  readonly onOpen: (session: string) => void;
}) {
  const gone = () => {
    onLeaving();
    tracking.gone(item, left);
  };

  const undo = () => {
    onLeaving();
    void tracking.undo(item, left);
  };

  if (left.kind === "sent")
    return <ReceiptRow waits said="Sent to ky" title={left.answer} action="Open chat" busy={false} onAction={() => onOpen(left.brief.session ?? MAIN_SESSION)} onGone={gone} />;

  if (left.kind === "rated") {
    // As ky has it now, with the reason the user may have added since.
    const brief = briefs.find(({ id }) => id === left.brief.id) ?? left.brief;

    return <Receipt brief={brief} busy={tracking.busy} onUndo={undo} onRate={(verdict, note) => tracking.rate(brief, verdict, note)} onGone={gone} />;
  }

  return <ReceiptRow waits said={left.kind === "cleared" ? "Cleared" : "Set aside"} title={left.kind === "cleared" ? item.title : left.brief.title} action="Undo" busy={tracking.busy} onAction={undo} onGone={gone} />;
}

/** Why ky would not do what was asked; nothing while there is no reason. */
export const Refusal = ({ children }: { readonly children: string | null }) =>
  children === null ? null : (
    <p className="ledger-refusal" role="status">
      {children}
    </p>
  );

// What ky is keeping track of between looks: what it started on its own (each kept or discarded once), then the work
// map, where an item that waits on the user carries its question and takes the answer. Hidden while there is none.
// A page that already read the Desk passes it in as `view`, so the two draw one read instead of asking twice.
export function Desk({ now, onOpen, view: given, onView, initialBrief = "", heading }: {
  now: number;
  onOpen: (session: string) => void;
  /** The page's own Desk read, when it has one: then Desk fetches nothing. */
  view?: DeskView | null;
  /** Takes what ky answers an action with, for a page that holds the view. */
  onView?: (view: DeskView) => void;
  /** The brief a push named: its question is opened. */
  initialBrief?: string;
  /** Where the keyboard goes once the last row is gone. */
  heading?: RefObject<HTMLElement | null>;
}) {
  const { open: connected } = useContext(DeskContext);
  const [view, setOwn] = useView(given);
  const tracking = useTracking(onView ?? setOwn);
  const rows = view === null ? [] : rowsOf(view, tracking.lefts);
  const none = useRef<HTMLElement>(null);
  const { list, acted } = useNextRow(rows, heading ?? none);

  if (view === null || (rows.length === 0 && view.starts.length === 0)) return null;

  return (
    <section className="feed-group desk" aria-label="Keeping track">
      <h3 className="feed-head">Keeping track</h3>
      {view.starts.length === 0 ? null : (
        <ul className="kit-rows">
          {view.starts.map((start) => (
            <StartRow key={start.id} start={start} now={now} busy={tracking.busy} onOpen={onOpen} onJudge={(verdict) => void tracking.judge(start.id, verdict)} />
          ))}
        </ul>
      )}
      {rows.length === 0 ? null : (
        <ul ref={list} className="kit-rows">
          {rows.map(({ id, item, question, left }, index) =>
            left === undefined ? (
              <ItemRow
                key={id}
                item={item}
                question={question}
                meta={itemMeta(item, saidOf(item, view.briefs), now)}
                busy={tracking.busy}
                connected={connected}
                initialBrief={initialBrief}
                onClear={() => void tracking.clear(item, index)}
                onAct={(brief, ...what) => tracking.act(item, brief, ...what)}
                onThumb={(brief, verdict) => void tracking.thumb(item, brief, verdict)}
                onOpen={onOpen}
              />
            ) : (
              <LeftRow
                key={id}
                item={item}
                left={left}
                briefs={view.briefs}
                tracking={tracking}
                onLeaving={() => {
                  acted.current = { id, index };
                }}
                onOpen={onOpen}
              />
            )
          )}
        </ul>
      )}
      <Refusal>{tracking.refusal}</Refusal>
    </section>
  );
}
