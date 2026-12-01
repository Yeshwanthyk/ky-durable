import { type ContextType, useCallback, useContext, useEffect, useRef, useState } from "react";
import { Icon } from "../../chat-kit/Icon";
import type { BriefVerdict, DeskView } from "../../protocol";
import { ApprovalsContext, useNeedingYou } from "../Approvals";
import { Desk, DeskContext, openBriefCount } from "../Desk";
import { SegmentedChoice } from "../kit/SettingRow";
import { LastNight } from "../LastNight";
import { BriefStage } from "./BriefStage";
import { Deck } from "./Deck";

const WORDS = ["One thing needs", "Two things need", "Three things need", "Four things need", "Five things need", "Six things need", "Seven things need", "Eight things need", "Nine things need"];

/** The greeting's one line: how many things wait on the user, in words while there are few. */
export const needsYou = (count: number) => (count === 0 ? "Nothing needs you" : `${WORDS[count - 1] ?? `${count} things need`} you`);

type DeskTab = "today" | "activity";

const TABS: ReadonlyArray<{ readonly value: DeskTab; readonly label: string }> = [
  { value: "today", label: "Today" },
  { value: "activity", label: "Activity" }
];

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

function deskSubtitle(view: DeskView | null, approvals: number): string {
  const handled = view?.briefs.filter((brief) => brief.status === "done").length ?? 0;
  const needsAttention = approvals + openBriefCount(view);

  return needsAttention === 0 && handled > 0
    ? `All done · ${handled} ${handled === 1 ? "thing" : "things"} handled`
    : needsYou(needsAttention);
}

function useDeskView(desk: ContextType<typeof DeskContext>) {
  const [view, setView] = useState<DeskView | null>(() => desk.live ?? null);

  const load = useCallback(() => desk.onView().then(setView, () => undefined), [desk]);

  useEffect(() => {
    if (desk.live !== undefined && desk.live !== null) setView(desk.live);
  }, [desk.live]);

  useEffect(() => {
    if (desk.open) void load();
  }, [desk.open, load]);

  return [view, setView] as const;
}

// What needs the user across every chat: waiting approvals, today's visual briefs with 1-tap action sheets,
// and an Activity tab for Last night and what ky is keeping track of.
export function DeskPage({ now, initialBrief = "", onOpen, onChats }: { now: number; initialBrief?: string; onOpen: (session: string) => void; onChats: () => void }) {
  const { approvals, waiting } = useContext(ApprovalsContext);
  const desk = useContext(DeskContext);
  const deck = useNeedingYou(approvals, waiting);
  const heading = useRef<HTMLHeadingElement>(null);

  const [tab, setTab] = useState<DeskTab>("today");
  const [view, setView] = useDeskView(desk);
  const [busy, setBusy] = useState(false);
  const [looking, setLooking] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);

  // Opening the page puts the keyboard on it, so Y, N and L answer from the first key.
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);

  const apply = (promise: Promise<DeskView | { readonly refused: string }>) => {
    setBusy(true);
    setRefusal(null);
    void promise
      .then((answer) => ("refused" in answer ? setRefusal(answer.refused) : setView(answer)), (error: Error) => setRefusal(error.message))
      .finally(() => setBusy(false));
  };

  const onAct = (brief: string, action: "done" | "pick", choice?: string, reply?: string) => apply(desk.onAct(brief, action, choice, reply));

  const onJudge = (start: string, verdict: "kept" | "discarded") => apply(desk.onJudge(start, verdict));

  const onRate = (brief: string, verdict: BriefVerdict, note?: string) => apply(desk.onRate(brief, verdict, note));

  const onLookNow = () => {
    if (!desk.onLookNow || looking) return;
    setLooking(true);
    setRefusal(null);
    void desk
      .onLookNow()
      .then(setView, (error: Error) => setRefusal(error.message))
      .finally(() => setLooking(false));
  };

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
            {deskSubtitle(view, deck.length)}
          </p>
        </div>
        <div className="desk-head-tabs">
          {desk.onLookNow ? <CheckNowButton looking={looking} connected={desk.open} onClick={onLookNow} /> : null}
          <SegmentedChoice small label="Desk view" value={tab} options={TABS} onChange={setTab} />
        </div>
      </header>
      <div className="desk-scroll" data-scroll>
        <div className="desk-column">
          {refusal ? (
            <p className="ledger-refusal" role="status">
              {refusal}
            </p>
          ) : null}
          {tab === "today" ? (
            <>
              {/* Mounted while empty, so the last card can finish leaving; it draws nothing once it has. */}
              <Deck deck={deck} heading={heading} />
              <BriefStage
                view={view}
                initialBrief={initialBrief}
                now={now}
                busy={busy}
                onAct={onAct}
                onJudge={onJudge}
                onRate={onRate}
                onOpenSession={onOpen}
              />
            </>
          ) : (
            <>
              <LastNight now={now} />
              <Desk now={now} onOpen={onOpen} />
            </>
          )}
        </div>
      </div>
    </section>
  );
}
