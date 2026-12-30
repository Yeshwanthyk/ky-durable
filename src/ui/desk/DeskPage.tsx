import { type ContextType, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "../../chat-kit/Icon";
import type { BriefAction, BriefVerdict, DeskView } from "../../protocol";
import { ApprovalsContext, useNeedingYou } from "../Approvals";
import { Desk, DeskContext, openBriefCount, questionsOf, Refusal } from "../Desk";
import { Button } from "../kit/Button";
import { WorkRow } from "../kit/WorkRow";
import { clockOf, wallIn } from "../schedule";
import { clockWords, kyZone } from "../time";
import { useStableCallback } from "../use-stable";
import { BriefStage, HandledBriefs, type Reasons, ReasonsContext, type Receipts } from "./BriefStage";
import { Deck } from "./Deck";

const WORDS = ["One thing needs", "Two things need", "Three things need", "Four things need", "Five things need", "Six things need", "Seven things need", "Eight things need", "Nine things need"];

/** The greeting's one line: how many things wait on the user, in words while there are few. */
export const needsYou = (count: number) => (count === 0 ? "Nothing needs you" : `${WORDS[count - 1] ?? `${count} things need`} you`);

function CheckNowButton({ looking, connected, onClick }: {
  readonly looking: boolean;
  readonly connected: boolean;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="desk-check-btn pressable"
      disabled={looking || !connected}
      aria-label="Check now"
      title="Run a proactive look now"
      onClick={onClick}
    >
      <Icon name="refresh" size={14} className={looking ? "desk-spin" : undefined} />
      <span>{looking ? "Looking…" : "Check now"}</span>
    </button>
  );
}

type AskingChat = { readonly session: string; readonly title: string };

const NONE: readonly AskingChat[] = [];

// The chats whose card waits for an answer, each a way to it: the answer is given there.
function AskingChats({ chats, onOpen }: { readonly chats: readonly AskingChat[]; readonly onOpen: (session: string) => void }) {
  if (chats.length === 0) return null;

  return (
    <section aria-label="Waiting in your chats">
      <h2 className="feed-head">Waiting in your chats</h2>
      <ul className="kit-rows">
        {chats.map(({ session, title }) => (
          <WorkRow
            key={session}
            status="needs"
            label={title}
            title={title}
            meta="Waiting for your answer"
            trailing={
              <Button size={28} aria-label={`Open chat: ${title}`} onClick={() => onOpen(session)}>
                Open chat
              </Button>
            }
          />
        ))}
      </ul>
    </section>
  );
}

/** A look time, "13:00", as the minute of the day it is. */
const minuteOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/** When ky looks next, and why when it booked that look itself: "ky looks again at 3:40 PM: the bank replies by then". */
function nextLook(view: DeskView, now: number): string | null {
  const booked = view.next !== null && view.next.at > now ? view.next : null;
  const wall = wallIn(now, kyZone());
  const sorted = view.looks.map(minuteOf).toSorted((a, b) => a - b);
  const minute = sorted.find((each) => each > wall.hour * 60 + wall.minute) ?? sorted[0];

  if (booked !== null) return `ky looks again at ${clockWords(booked.at)}${booked.why === "" ? "" : `: ${booked.why}`}`;

  return minute === undefined ? null : `ky looks again at ${clockOf(Math.floor(minute / 60), minute % 60)}`;
}

function deskSubtitle(view: DeskView | null, waiting: number, now: number): string {
  const handled = view?.briefs.filter((brief) => brief.status === "done").length ?? 0;
  const needsAttention = waiting + openBriefCount(view);

  if (view === null && needsAttention === 0) return "Loading…";

  const standing = needsAttention === 0 && handled > 0 ? `All done · ${handled} handled` : needsYou(needsAttention);
  const next = view === null ? null : nextLook(view, now);

  return next === null ? standing : `${standing} · ${next}`;
}

function useDeskView(desk: ContextType<typeof DeskContext>) {
  const [view, setView] = useState<DeskView | null>(() => desk.live ?? null);
  // The socket's actions object changes with every live push: keep one identity for the read, so the page asks once
  // when it opens (and on each reconnect), not again for each push it already has.
  const read = useStableCallback(() => desk.onView());
  const load = useCallback(() => read().then(setView, () => undefined), [read]);

  useEffect(() => {
    if (desk.live !== undefined && desk.live !== null) setView(desk.live);
  }, [desk.live]);

  useEffect(() => {
    if (desk.open) void load();
  }, [desk.open, load]);

  return [view, setView] as const;
}

/** The view without the questions about tracked items: each is drawn on its item's row, not a second time among the briefs. */
function inboxOf(view: DeskView | null): DeskView | null {
  if (view === null) return null;
  const questions = new Set([...questionsOf(view).values()].map(({ id }) => id));

  return { ...view, briefs: view.briefs.filter(({ id }) => !questions.has(id)) };
}

// What needs the user across every chat, in one prioritized page: waiting approvals and today's open briefs first,
// then what ky is keeping track of, with the questions it needs answered, and finally what was handled today.
export function DeskPage({ now, initialBrief = "", asking = NONE, onOpen, onChats }: { now: number; initialBrief?: string; asking?: readonly AskingChat[]; onOpen: (session: string) => void; onChats: () => void }) {
  const { approvals, waiting } = useContext(ApprovalsContext);
  const desk = useContext(DeskContext);
  const deck = useNeedingYou(approvals, waiting);
  const heading = useRef<HTMLHeadingElement>(null);

  const [view, setView] = useDeskView(desk);
  const [busy, setBusy] = useState(false);
  const [looking, setLooking] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);

  // Opening the page puts the keyboard on it, so Y, N and L answer from the first key.
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);

  const [reasons, setReasons] = useState<Reasons>(new Map());

  const typing = useMemo(
    () => ({
      reasons,
      setReason: (brief: string, reason: string | null) =>
        setReasons((current) => {
          const next = new Map(current);

          if (reason === null) next.delete(brief);
          else next.set(brief, reason);

          return next;
        })
    }),
    [reasons]
  );

  const [receipts, setReceipts] = useState<Receipts>(new Map());
  const dropReceipt = (brief: string) => setReceipts((current) => new Map([...current].filter(([id]) => id !== brief)));

  /** Shows what ky answers; resolves with why it refused, or null. */
  const ask = async (promise: Promise<DeskView | { readonly refused: string }>): Promise<string | null> => {
    setBusy(true);
    setRefusal(null);
    const answer = await promise.catch((error: Error) => ({ refused: error.message }));
    setBusy(false);

    if ("refused" in answer) return answer.refused;

    setView(answer);

    return null;
  };

  /** Also says why it refused, over the page; resolves whether ky took it. */
  const apply = async (promise: Promise<DeskView | { readonly refused: string }>): Promise<boolean> => {
    const refused = await ask(promise);
    setRefusal(refused);

    return refused === null;
  };

  const onAct = async (brief: string, action: BriefAction, choice?: string, reply?: string) => {
    const refused = await ask(desk.onAct(brief, action, choice, reply));

    // Words the user typed say it themselves, where they are kept.
    if (action !== "pick" || choice !== undefined) setRefusal(refused);

    return refused;
  };

  const onRate = (brief: string, verdict: BriefVerdict | null, note?: string) => apply(desk.onRate(brief, verdict, note));

  // The receipt and the reason are kept first: they draw once the brief is done, so its row never blinks away between.
  const onClear = async (brief: string, verdict: BriefVerdict, above: readonly string[]) => {
    setReceipts((current) => new Map(current).set(brief, above));
    typing.setReason(brief, verdict === "noise" ? "" : null);
    const cleared = await apply(desk.onRate(brief, verdict).then((rated) => ("refused" in rated ? rated : desk.onAct(brief, "done"))));

    if (!cleared) dropReceipt(brief);
  };

  const onUndo = async (brief: string) => {
    if (await apply(desk.onAct(brief, "undo").then((reopened) => ("refused" in reopened ? reopened : desk.onRate(brief, null))))) onGone(brief);
  };

  const onGone = (brief: string) => {
    dropReceipt(brief);
    typing.setReason(brief, null);
  };

  const onLookNow = () => {
    if (!desk.onLookNow || looking) return;
    setLooking(true);
    setRefusal(null);
    void desk
      .onLookNow()
      .then(setView, (error: Error) => setRefusal(error.message))
      .finally(() => setLooking(false));
  };

  const subtitle = deskSubtitle(view, deck.length + asking.length, now);

  return (
    <section className="stage artifacts desk-page" aria-label="Desk">
      <header className="artifacts-head rt-page-head desk-head">
        <button type="button" className="icon-button pressable drawer-toggle" aria-label="Chats" onClick={onChats}>
          <Icon name="menu" size={18} />
        </button>
        <div className="rt-page-title">
          <h1 ref={heading} tabIndex={-1}>
            Today&apos;s work
          </h1>
          <p className="desk-count" aria-live="polite">
            {subtitle}
          </p>
        </div>
        <div className="desk-head-actions">
          {desk.onLookNow ? <CheckNowButton looking={looking} connected={desk.open} onClick={onLookNow} /> : null}
        </div>
      </header>
      <div className="desk-scroll" data-scroll>
        <div className="desk-column">
          <Refusal>{refusal}</Refusal>
          {/* Mounted while empty, so the last card can finish leaving; it draws nothing once it has. */}
          <Deck deck={deck} heading={heading} />
          <AskingChats chats={asking} onOpen={onOpen} />
          <ReasonsContext.Provider value={typing}>
            <BriefStage
              view={inboxOf(view)}
              initialBrief={initialBrief}
              busy={busy}
              connected={desk.open}
              heading={heading}
              receipts={receipts}
              onAct={onAct}
              onRate={onRate}
              onClear={(brief, verdict, above) => void onClear(brief, verdict, above)}
              onUndo={(brief) => void onUndo(brief)}
              onGone={onGone}
              onOpenSession={onOpen}
            />
            <Desk now={now} onOpen={onOpen} view={view} onView={setView} initialBrief={initialBrief} heading={heading} />
            <HandledBriefs view={view} initialBrief={initialBrief} busy={busy} receipts={receipts} onAct={onAct} onRate={onRate} />
          </ReasonsContext.Provider>
        </div>
      </div>
    </section>
  );
}
