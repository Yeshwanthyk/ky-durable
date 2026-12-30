import { createContext, type ReactNode, type RefObject, useContext, useEffect, useId, useRef, useState } from "react";
import { Icon, type IconName } from "../../chat-kit/Icon";
import { failedRoutine } from "../../automations/contract";
import { NEVER_AGAIN, VERDICT_REASON_CHARS } from "../../dreaming/contract";
import type { BriefAction, BriefItem, BriefKind, BriefVerdict, BriefView, DeskView } from "../../protocol";
import { RoutinesContext } from "../Automations";
import { Markdown } from "../Markdown";
import { FailureActions, RawError } from "../RoutineFailure";
import { useStableCallback } from "../use-stable";

const KIND_ICON: Readonly<Record<BriefKind, IconName>> = {
  decision: "clock",
  summary: "file",
  draft: "pencil",
  alert: "alert"
};

/** Resolves with why ky didn't take it, or null. */
export type OnAct = (action: BriefAction, choice?: string, reply?: string) => Promise<string | null>;

/** Resolves whether ky took it. */
type OnRate = (verdict: BriefVerdict | null, note?: string) => Promise<boolean>;

/** A handled brief's answer when it says something beyond "Done". */
function meaningfulAnswer(brief: BriefView): string | null {
  const answer = brief.answer?.trim() ?? "";

  if (answer === "" || answer.toLowerCase() === "done" || answer === brief.title) return null;

  return answer;
}

export function BriefFacts({ facts }: { readonly facts: BriefView["facts"] }) {
  if (facts.length === 0) return null;

  return (
    <p className="brief-facts">
      {facts.map((fact, index) => (
        <span key={`${fact.label}-${index}`} className="brief-fact">
          {fact.label === "" ? null : <span className="brief-fact-label">{fact.label}</span>}
          {fact.value === "" ? null : <span className="brief-fact-value">{fact.value}</span>}
        </span>
      ))}
    </p>
  );
}

function BriefItems({ items }: { readonly items: readonly BriefItem[] }) {
  if (items.length === 0) return null;

  return (
    <ul className="brief-items">
      {items.map((item, index) => (
        <li key={`${item.title}-${index}`} className="brief-item">
          <span className="brief-item-title">{item.title}</span>
          {item.detail ? <span className="brief-item-detail">{item.detail}</span> : null}
          {item.meta ? <span className="brief-item-meta">{item.meta}</span> : null}
          {item.body ? (
            <div className="brief-item-body">
              <Markdown source={item.body} />
            </div>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/**
 * The briefs a thumb just cleared on this page, each with the briefs that were above it: it shows its receipt in its
 * row's place once it is done, before it joins the handled ones.
 */
export type Receipts = ReadonlyMap<string, readonly string[]>;

/**
 * Why each brief was unnecessary, while its form is open: by brief and above the lists, so one that moves between them,
 * as when it is undone in another tab, keeps what was typed.
 */
export type Reasons = ReadonlyMap<string, string>;

export const ReasonsContext = createContext<{ readonly reasons: Reasons; readonly setReason: (brief: string, reason: string | null) => void }>({
  reasons: new Map(),
  setReason: () => {}
});

const RATINGS = [
  { verdict: "useful", label: "Useful", icon: "thumbUp" },
  { verdict: "noise", label: "Unnecessary", icon: "thumbDown" }
] as const;

function Thumbs({ verdict, busy = false, onPress }: { readonly verdict: BriefVerdict | null; readonly busy?: boolean; readonly onPress: (pressed: BriefVerdict) => void }) {
  return (
    <span className="brief-rate">
      {RATINGS.map((each) => (
        <button
          key={each.verdict}
          type="button"
          className="brief-rate-btn pressable"
          aria-label={each.label}
          title={each.label}
          aria-pressed={verdict === each.verdict}
          disabled={busy}
          onClick={() => onPress(each.verdict)}
        >
          <Icon name={each.icon} size={14} />
        </button>
      ))}
    </span>
  );
}

/** Asks why a 👎, which may stay blank; drawn while the brief has a reason being typed. */
function ReasonForm({ brief, onRate }: { readonly brief: BriefView; readonly onRate: OnRate }) {
  const { id, verdict } = brief;
  const { reasons, setReason } = useContext(ReasonsContext);
  const reason = reasons.get(id);
  const [sending, setSending] = useState(false);

  if (reason === undefined || verdict !== "noise") return null;

  const send = async (words: string) => {
    if (words === "") {
      setReason(id, null);

      return;
    }

    setSending(true);

    // Not taken, as when the connection dropped, it stays to send again.
    if (await onRate("noise", words)) setReason(id, null);
    setSending(false);
  };

  return (
    <form
      className="brief-rate-form"
      onSubmit={(event) => {
        event.preventDefault();
        void send(reason.trim());
      }}
    >
      <input
        autoFocus={reason === ""}
        aria-label="Why unnecessary"
        value={reason}
        maxLength={VERDICT_REASON_CHARS}
        placeholder="Why? (optional)"
        onChange={(event) => setReason(id, event.target.value)}
      />
      <button type="submit" className="brief-action pressable" disabled={sending}>
        {reason.trim() === "" ? "Skip" : "Send"}
      </button>
      <button type="button" className="brief-action pressable" disabled={sending} onClick={() => void send(NEVER_AGAIN)}>
        {NEVER_AGAIN}
      </button>
    </form>
  );
}

/** A handled brief's rating: the other thumb changes it, the same one takes it back. */
function BriefRating({ brief, onRate }: { readonly brief: BriefView; readonly onRate: OnRate }) {
  const { id, verdict } = brief;
  const { setReason } = useContext(ReasonsContext);

  const press = (pressed: BriefVerdict) => {
    void onRate(verdict === pressed ? null : pressed);
    setReason(id, pressed === "noise" && verdict !== "noise" ? "" : null);
  };

  return (
    <>
      <Thumbs verdict={verdict} onPress={press} />
      <ReasonForm brief={brief} onRate={onRate} />
    </>
  );
}

const hasDetail = (brief: BriefView) => brief.body !== "" || brief.items.length > 0;

export function BriefDetail({ brief }: { readonly brief: BriefView }) {
  if (!hasDetail(brief)) return null;

  return (
    <div className="brief-detail-wrap">
      <div className="brief-detail">
        {brief.body === "" ? null : (
          <div className="brief-body">
            {failedRoutine(brief.ref) === null ? <Markdown source={brief.body} /> : <RawError error={brief.body} />}
          </div>
        )}
        <BriefItems items={brief.items} />
      </div>
    </div>
  );
}

const OFFLINE = "Not sent: you're offline. Your answer is kept here.";

/** The user's own words as the answer. Enter sends; Escape leaves the field, and the words stay. */
function AnswerForm({ label, draft, focus, blocked, onDraft, onSend, onLeave }: {
  readonly label: string;
  readonly draft: string;
  readonly focus: boolean;
  /** Nothing can be sent now: ky is taking something else, or the connection is down. */
  readonly blocked: boolean;
  readonly onDraft: (draft: string) => void;
  readonly onSend: (answer: string) => void;
  readonly onLeave: () => void;
}) {
  const answer = draft.trim();

  return (
    <form
      className="brief-reply"
      onSubmit={(event) => {
        event.preventDefault();

        if (answer !== "" && !blocked) onSend(answer);
      }}
    >
      <input
        autoFocus={focus}
        aria-label={`Your answer: ${label}`}
        value={draft}
        placeholder="Your answer…"
        enterKeyHint="send"
        onChange={(event) => onDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.stopPropagation();
          onLeave();
        }}
      />
      <button type="submit" className="brief-action pressable" data-variant="primary" disabled={blocked || answer === ""}>
        Send
      </button>
    </form>
  );
}

/** The user's own answer to a brief: the words, whether they are writing them, and why they weren't sent. */
function useOwnWords(onAct: OnAct, connected: boolean) {
  const [draft, setDraft] = useState("");
  const [writing, setWriting] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);

  const send = async (words: string) => {
    setRefused(null);
    setRefused(await onAct("pick", undefined, words));
  };

  return { draft, setDraft, writing, setWriting, send, problem: !connected && draft.trim() !== "" ? OFFLINE : refused };
}

/** A brief's answers: its options, then the user's own words, asked for at once where they are the only answer. */
function Answers({ brief, wordsOnly, blocked, words, onAct, onLeave }: {
  readonly brief: BriefView;
  readonly wordsOnly: boolean;
  readonly blocked: boolean;
  readonly words: ReturnType<typeof useOwnWords>;
  readonly onAct: OnAct;
  readonly onLeave: () => void;
}) {
  return (
    <>
      {brief.options.map((option) => (
        <button
          key={option.label}
          type="button"
          className="brief-action pressable"
          title={option.detail}
          disabled={blocked}
          onClick={() => void onAct("pick", option.label, option.reply)}
        >
          {option.label}
        </button>
      ))}
      {brief.kind === "decision" && !wordsOnly ? (
        <button type="button" className="brief-action pressable" aria-expanded={words.writing} onClick={() => words.setWriting(!words.writing)}>
          {brief.options.length === 0 ? "Answer…" : "Something else…"}
        </button>
      ) : null}
      {wordsOnly || words.writing ? (
        <AnswerForm label={brief.title} draft={words.draft} focus={words.writing} blocked={blocked} onDraft={words.setDraft} onSend={(answer) => void words.send(answer)} onLeave={onLeave} />
      ) : null}
    </>
  );
}

const DetailsButton = ({ open, onToggle }: { readonly open: boolean; readonly onToggle: () => void }) => (
  <button type="button" className="brief-action pressable" data-variant="quiet" aria-expanded={open} onClick={onToggle}>
    Details
  </button>
);

const OpenChat = ({ session, quiet, onOpen }: { readonly session: string | null; readonly quiet: boolean; readonly onOpen: (session: string) => void }) =>
  session ? (
    <button type="button" className="brief-action pressable" data-variant={quiet ? "quiet" : undefined} onClick={() => onOpen(session)}>
      Open chat
    </button>
  ) : null;

/** What can be done about the routine a brief says failed; nothing on any other brief. */
function RoutineActions({ brief, open, onToggle }: { readonly brief: BriefView; readonly open: boolean; readonly onToggle: () => void }) {
  const failed = failedRoutine(brief.ref);
  const { automations, onOpen } = useContext(RoutinesContext);

  if (failed === null) return null;

  return <FailureActions routine={automations.find(({ id }) => id === failed)} shown={open} onShow={brief.body === "" ? null : onToggle} onOpen={onOpen} />;
}

/** Why the user's words weren't sent; nothing while they can be. */
const Unsent = ({ children }: { readonly children: string | null }) =>
  children === null ? null : (
    <p className="brief-refusal" role="status">
      {children}
    </p>
  );

/** What the user can do with an open brief. On a tracked item it is a question: put off for later, and asking for words at once when it has no options. */
export function BriefActions({
  brief,
  busy,
  connected,
  tracked = false,
  open,
  onToggle,
  onAct,
  onClear,
  onOpenSession
}: {
  readonly brief: BriefView;
  readonly busy: boolean;
  readonly connected: boolean;
  /** Drawn on the row of the work map item it asks about. */
  readonly tracked?: boolean;
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly onAct: OnAct;
  readonly onClear: (verdict: BriefVerdict) => void;
  readonly onOpenSession: (session: string) => void;
}) {
  const group = useRef<HTMLDivElement>(null);
  const words = useOwnWords(onAct, connected);
  // Beside options, Done and Open chat step back: the choices come first.
  const choosing = tracked || words.writing || brief.options.length > 0 || failedRoutine(brief.ref) !== null;
  const blocked = busy || !connected;

  return (
    <div ref={group} className="brief-actions" role="group" aria-label={brief.title} tabIndex={-1}>
      <Answers
        brief={brief}
        wordsOnly={tracked && brief.options.length === 0}
        blocked={blocked}
        words={words}
        onAct={onAct}
        onLeave={() => group.current?.focus({ preventScroll: true })}
      />
      <RoutineActions brief={brief} open={open} onToggle={onToggle} />
      {tracked && hasDetail(brief) ? <DetailsButton open={open} onToggle={onToggle} /> : null}
      <button type="button" className="brief-action pressable" data-variant={choosing ? "quiet" : "primary"} disabled={blocked} onClick={() => void onAct("done")}>
        {tracked ? "Later" : "Done"}
      </button>
      <OpenChat session={brief.session} quiet={choosing} onOpen={onOpenSession} />
      <Thumbs verdict={brief.verdict} busy={blocked} onPress={onClear} />
      <Unsent>{words.problem}</Unsent>
    </div>
  );
}

/** What can still be said of a handled brief: a plain Done undone, as it sent nothing, and the rating. */
function HandledActions({ brief, busy, onAct, onRate }: { readonly brief: BriefView; readonly busy: boolean; readonly onAct: OnAct; readonly onRate: OnRate }) {
  return (
    <div className="brief-actions" role="group" aria-label={brief.title}>
      {brief.answer === null ? (
        <button type="button" className="brief-action pressable" disabled={busy} onClick={() => void onAct("undo")}>
          Undo
        </button>
      ) : null}
      <BriefRating brief={brief} onRate={onRate} />
    </div>
  );
}

function BriefRowMeta({ brief, handled }: { readonly brief: BriefView; readonly handled: boolean }) {
  const answer = handled ? meaningfulAnswer(brief) : null;

  if (answer !== null) {
    return (
      <span className="brief-answer">
        <Icon name="check" size={11} />
        {answer}
      </span>
    );
  }

  return brief.subtitle === "" ? null : <span className="brief-sub">{brief.subtitle}</span>;
}

/** What a row says before it is opened: its kind, title and, once handled, how it was. */
function BriefCopy({ brief, handled }: { readonly brief: BriefView; readonly handled: boolean }) {
  return (
    <>
      <span className="brief-mark" data-tone={brief.tone}>
        <Icon name={handled ? "check" : KIND_ICON[brief.kind]} size={15} />
      </span>
      <span className="brief-copy">
        <span className="brief-kind">{brief.label}</span>
        <span className="brief-title">{brief.title}</span>
        <BriefRowMeta brief={brief} handled={handled} />
        {handled && brief.reason !== null ? <span className="brief-sub">Not useful: {brief.reason}</span> : null}
      </span>
    </>
  );
}

/** One brief in the flat list: a scannable row that opens its body and items in place, over its `actions`. */
function BriefRow({ brief, open, handled, onToggle, actions }: {
  readonly brief: BriefView;
  readonly open: boolean;
  readonly handled: boolean;
  readonly onToggle: () => void;
  readonly actions: ReactNode;
}) {
  const detailId = useId();

  return (
    <li className="brief-row" data-kind={brief.kind} data-tone={brief.tone} data-handled={handled || undefined} data-open={open || undefined}>
      {/* A handled one opens to Undo and its rating even with nothing more to read. */}
      {handled || hasDetail(brief) ? (
        <button type="button" className="brief-row-toggle pressable" aria-expanded={open} aria-controls={detailId} onClick={onToggle}>
          <BriefCopy brief={brief} handled={handled} />
          <Icon name="chevronRight" size={12} className="brief-chevron" />
        </button>
      ) : (
        <div className="brief-row-toggle" data-plain>
          <BriefCopy brief={brief} handled={handled} />
        </div>
      )}

      {handled ? null : <BriefFacts facts={brief.facts} />}

      {open ? (
        <div id={detailId}>
          <BriefDetail brief={brief} />
        </div>
      ) : null}

      {/* What it says comes first: the buttons sit under all of it. */}
      {!handled || open ? actions : null}
    </li>
  );
}

/** What came of the thumb, as the receipt says it. */
function clearedAs({ verdict, reason }: BriefView): string {
  if (reason === NEVER_AGAIN) return "ky won't raise this again";

  return verdict === "useful" ? "Cleared · useful" : "Cleared · not useful";
}

const RECEIPT_MS = 6_000;

/** A receipt's one line in the row's place: what was done, to what, and the one thing left to do about it. Gone after a few seconds. */
export function ReceiptRow({ said, title, action, busy, asking = false, held = false, waits = false, onAction, onGone, children }: {
  readonly said: string;
  readonly title: string;
  readonly action: string;
  readonly busy: boolean;
  /** Something under the line has the keyboard's place. */
  readonly asking?: boolean;
  /** It stays, whatever the time. */
  readonly held?: boolean;
  /** It also stays while the mouse is on it. */
  readonly waits?: boolean;
  readonly onAction: () => void;
  readonly onGone: () => void;
  readonly children?: ReactNode;
}) {
  const id = useId();
  const row = useRef<HTMLLIElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const gone = useStableCallback(onGone);

  // What was pressed, and later the reason's button, take the keyboard's place with them: it goes on to the action.
  useEffect(() => {
    if (!asking && document.activeElement === document.body) button.current?.focus({ preventScroll: true });
  }, [asking]);

  useEffect(() => {
    if (held || busy) return;
    let since = Date.now();

    const timer = setInterval(() => {
      if (staying(row.current, waits)) since = Date.now();
      else if (Date.now() - since >= RECEIPT_MS) gone();
    }, 500);

    return () => clearInterval(timer);
  }, [asking, held, waits, busy, gone]);

  return (
    <li ref={row} className="brief-row brief-receipt">
      <div className="brief-receipt-line">
        <Icon name="check" size={15} />
        <span id={id} className="brief-receipt-said" role="status">
          {said}
        </span>
        <span className="brief-receipt-title">{title}</span>
        <button ref={button} type="button" className="brief-action pressable" data-variant="quiet" aria-describedby={id} disabled={busy} onClick={onAction}>
          {action}
        </button>
      </div>
      {children}
    </li>
  );
}

/** Whether the user is still at a receipt: typing in it or, where it `waits`, with the mouse on it. */
function staying(row: HTMLElement | null, waits: boolean): boolean {
  if (row === null) return false;

  if (row.querySelector("form")?.contains(document.activeElement)) return true;

  // A tap leaves :hover behind on a touch screen, so only a real pointer counts.
  return waits && window.matchMedia("(hover: hover)").matches && row.matches(":hover");
}

/** What is left of a brief a thumb cleared, with Undo. A 👎 also asks why, and stays while the user is answering. */
export function Receipt({ brief, busy, onUndo, onRate, onGone }: {
  readonly brief: BriefView;
  readonly busy: boolean;
  readonly onUndo: () => void;
  readonly onRate: OnRate;
  readonly onGone: () => void;
}) {
  const reason = useContext(ReasonsContext).reasons.get(brief.id);

  return (
    <ReceiptRow
      said={clearedAs(brief)}
      title={brief.title}
      action="Undo"
      busy={busy}
      asking={reason !== undefined}
      held={(reason ?? "").trim() !== ""}
      onAction={onUndo}
      onGone={onGone}
    >
      <ReasonForm brief={brief} onRate={onRate} />
    </ReceiptRow>
  );
}

const NO_BRIEFS: readonly BriefView[] = [];

/** The open briefs, with each receipt under what is left of the briefs that were above it. */
function withReceipts(view: DeskView | null, receipts: Receipts): readonly BriefView[] {
  const briefs = view?.briefs ?? NO_BRIEFS;
  const shown = briefs.filter((brief) => brief.status === "open");

  for (const [id, above] of receipts) {
    const cleared = briefs.find((brief) => brief.id === id && brief.status === "done");

    if (cleared !== undefined) shown.splice(shown.findLastIndex((brief) => above.includes(brief.id)) + 1, 0, cleared);
  }

  return shown;
}

/** Which briefs are open, the one the page was opened on among them, and the way to open or close one. */
function useExpanded(initialBrief: string): readonly [ReadonlySet<string>, (id: string) => void] {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => (initialBrief === "" ? new Set() : new Set([initialBrief])));

  useEffect(() => {
    if (initialBrief === "") return;

    setExpanded((current) => (current.has(initialBrief) ? current : new Set(current).add(initialBrief)));
  }, [initialBrief]);

  const toggle = (id: string) =>
    setExpanded((current) => {
      const next = new Set(current);

      if (next.has(id)) next.delete(id);
      else next.add(id);

      return next;
    });

  return [expanded, toggle];
}

/** A handled brief takes its focused button with it: the keyboard goes on to the brief that took its place. */
export function useNextRow(shown: ReadonlyArray<{ readonly id: string }>, heading: RefObject<HTMLElement | null>) {
  const list = useRef<HTMLUListElement>(null);
  const acted = useRef<{ readonly id: string; readonly index: number } | null>(null);

  useEffect(() => {
    if (acted.current === null || shown.some((row) => row.id === acted.current?.id)) return;
    const row = list.current?.children[Math.min(acted.current.index, shown.length - 1)];
    acted.current = null;

    if (document.activeElement === document.body) (row?.querySelector("button") ?? heading.current)?.focus({ preventScroll: true });
  }, [shown, heading]);

  return { list, acted };
}

/**
 * Today's briefs as a flat, prioritized inbox: each open brief is one scannable row with its direct actions, and
 * opens its body and items in place. Handled briefs live in HandledBriefs, below the active work.
 */
export function BriefStage({
  view,
  initialBrief,
  busy,
  connected,
  heading,
  receipts,
  onAct,
  onRate,
  onClear,
  onUndo,
  onGone,
  onOpenSession
}: {
  readonly view: DeskView | null;
  readonly initialBrief: string;
  readonly busy: boolean;
  readonly connected: boolean;
  /** Where the keyboard goes once the last brief is handled. */
  readonly heading: RefObject<HTMLElement | null>;
  readonly receipts: Receipts;
  readonly onAct: (brief: string, ...what: Parameters<OnAct>) => ReturnType<OnAct>;
  readonly onRate: (brief: string, verdict: BriefVerdict | null, note?: string) => Promise<boolean>;
  /** Rate an open brief and mark it done, in one. */
  readonly onClear: (brief: string, verdict: BriefVerdict, above: readonly string[]) => void;
  /** Take back both. */
  readonly onUndo: (brief: string) => void;
  /** A receipt's few seconds are over. */
  readonly onGone: (brief: string) => void;
  readonly onOpenSession: (session: string) => void;
}) {
  const shown = withReceipts(view, receipts);
  const [expanded, toggle] = useExpanded(initialBrief);

  const { list, acted } = useNextRow(shown, heading);

  if (shown.length === 0) return null;

  return (
    <section className="feed-group briefs" aria-label="Briefs">
      <h2 className="feed-head">Briefs</h2>
      <ul ref={list} className="brief-list">
        {shown.map((brief, index) =>
          brief.status === "open" ? (
            <BriefRow
              key={brief.id}
              brief={brief}
              open={expanded.has(brief.id)}
              handled={false}
              onToggle={() => toggle(brief.id)}
              actions={
                <BriefActions
                  brief={brief}
                  busy={busy}
                  connected={connected}
                  open={expanded.has(brief.id)}
                  onToggle={() => toggle(brief.id)}
                  onAct={(action, choice, reply) => {
                    acted.current = { id: brief.id, index };

                    return onAct(brief.id, action, choice, reply);
                  }}
                  onClear={(verdict) => {
                    acted.current = { id: brief.id, index };
                    onClear(brief.id, verdict, shown.slice(0, index).map((each) => each.id));
                  }}
                  onOpenSession={onOpenSession}
                />
              }
            />
          ) : (
            <Receipt
              key={brief.id}
              brief={brief}
              busy={busy}
              onUndo={() => onUndo(brief.id)}
              onRate={(verdict, note) => onRate(brief.id, verdict, note)}
              onGone={() => onGone(brief.id)}
            />
          )
        )}
      </ul>
    </section>
  );
}

/** What today's briefs came to, folded away under the active list. */
export function HandledBriefs({
  view,
  initialBrief,
  busy,
  receipts,
  onAct,
  onRate
}: {
  readonly view: DeskView | null;
  readonly initialBrief: string;
  readonly busy: boolean;
  readonly receipts: Receipts;
  readonly onAct: (brief: string, action: BriefAction) => Promise<string | null>;
  readonly onRate: (brief: string, verdict: BriefVerdict | null, note?: string) => Promise<boolean>;
}) {
  const handled = view === null ? NO_BRIEFS : view.briefs.filter((brief) => brief.status === "done" && !receipts.has(brief.id));
  const [open, setOpen] = useState(() => initialBrief !== "" && handled.some((brief) => brief.id === initialBrief));
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => (initialBrief === "" ? new Set() : new Set([initialBrief])));
  // A push opens its row once: after that the user may fold the list away again.
  const openedByPush = useRef(false);

  useEffect(() => {
    if (openedByPush.current || initialBrief === "" || !handled.some((brief) => brief.id === initialBrief)) return;

    openedByPush.current = true;
    setOpen(true);
    setExpanded((current) => (current.has(initialBrief) ? current : new Set(current).add(initialBrief)));
  }, [initialBrief, handled]);

  const toggle = (id: string) =>
    setExpanded((current) => {
      const next = new Set(current);

      if (next.has(id)) next.delete(id);
      else next.add(id);

      return next;
    });

  if (handled.length === 0) return null;

  return (
    <details className="brief-handled" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>
        <Icon name="chevronRight" size={12} className="brief-handled-chevron" />
        Handled today ({handled.length})
      </summary>
      <ul className="brief-list">
        {handled.map((brief) => (
          <BriefRow
            key={brief.id}
            brief={brief}
            open={expanded.has(brief.id)}
            handled
            onToggle={() => toggle(brief.id)}
            actions={<HandledActions brief={brief} busy={busy} onAct={(action) => onAct(brief.id, action)} onRate={(verdict, note) => onRate(brief.id, verdict, note)} />}
          />
        ))}
      </ul>
    </details>
  );
}
