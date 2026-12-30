import { useEffect, useId, useRef, useState } from "react";
import { Icon, type IconName } from "../../chat-kit/Icon";
import { VERDICT_REASON_CHARS } from "../../dreaming/contract";
import type { BriefAction, BriefItem, BriefKind, BriefVerdict, BriefView, DeskView } from "../../protocol";
import { Markdown } from "../Markdown";
import { clock } from "../time";

const KIND_ICON: Readonly<Record<BriefKind, IconName>> = {
  decision: "clock",
  summary: "file",
  draft: "pencil",
  alert: "alert"
};

type OnAct = (action: BriefAction, choice?: string, reply?: string) => void;

type OnRate = (verdict: BriefVerdict | null, note?: string) => void;

/** Format HH:MM (24h) as a friendly clock string like "1:00 PM". */
function formatLookTime(hhmm: string): string {
  const [h = 0, m = 0] = hhmm.split(":").map(Number);
  const date = new Date();
  date.setHours(h, m, 0, 0);

  return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(date);
}

/** Next scheduled look label for the quiet empty state ("Next look at 1:00 PM"). */
function nextLookLabel(view: DeskView | null, now: number): string | null {
  if (view === null) return null;

  if (view.next !== null && view.next.at > now) return clock(view.next.at);

  if (view.looks.length === 0) return null;
  const current = new Date(now);
  const minutes = current.getHours() * 60 + current.getMinutes();
  const sorted = [...view.looks].toSorted();
  const upcoming = sorted.find((time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5)) > minutes) ?? sorted[0];

  return upcoming === undefined ? null : formatLookTime(upcoming);
}

/** A handled brief's answer when it says something beyond "Done". */
function meaningfulAnswer(brief: BriefView): string | null {
  const answer = brief.answer?.trim() ?? "";

  if (answer === "" || answer.toLowerCase() === "done" || answer === brief.title) return null;

  return answer;
}

function BriefFacts({ facts }: { readonly facts: BriefView["facts"] }) {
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

/** 👍 or 👎 on a brief: the other one changes it, the same one takes it back. A 👎 then asks why, which may stay blank. */
function BriefRating({ verdict, onRate }: { readonly verdict: BriefView["verdict"]; readonly onRate: OnRate }) {
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState("");

  const press = (pressed: BriefVerdict) => {
    onRate(verdict === pressed ? null : pressed);
    setAsking(pressed === "noise" && verdict !== "noise");
    setNote("");
  };

  return (
    <>
      <span className="brief-rate">
        <button type="button" className="brief-rate-btn pressable" aria-label="Useful" title="Useful" aria-pressed={verdict === "useful"} onClick={() => press("useful")}>
          <Icon name="thumbUp" size={14} />
        </button>
        <button type="button" className="brief-rate-btn pressable" aria-label="Unnecessary" title="Unnecessary" aria-pressed={verdict === "noise"} onClick={() => press("noise")}>
          <Icon name="thumbDown" size={14} />
        </button>
      </span>
      {asking && verdict === "noise" ? (
        <form
          className="brief-rate-form"
          onSubmit={(event) => {
            event.preventDefault();
            setAsking(false);

            if (note.trim() !== "") onRate("noise", note.trim());
          }}
        >
          <input
            autoFocus
            aria-label="Why unnecessary"
            value={note}
            maxLength={VERDICT_REASON_CHARS}
            placeholder="Why was this unnecessary? (optional)"
            onChange={(event) => setNote(event.target.value)}
          />
          <button type="submit" className="brief-action pressable">
            {note.trim() === "" ? "Skip" : "Send"}
          </button>
        </form>
      ) : null}
    </>
  );
}

function BriefDetail({ brief }: { readonly brief: BriefView }) {
  if (brief.body === "" && brief.items.length === 0) return null;

  return (
    <div className="brief-detail-wrap">
      <div className="brief-detail">
        {brief.body === "" ? null : (
          <div className="brief-body">
            <Markdown source={brief.body} />
          </div>
        )}
        <BriefItems items={brief.items} />
      </div>
    </div>
  );
}

function BriefActions({
  brief,
  busy,
  onAct,
  onRate,
  onOpenSession
}: {
  readonly brief: BriefView;
  readonly busy: boolean;
  readonly onAct: OnAct;
  readonly onRate: OnRate;
  readonly onOpenSession: (session: string) => void;
}) {
  // Beside options, Done and Open chat step back: the choices come first.
  const choosing = brief.options.length > 0;

  return (
    <div className="brief-actions" role="group" aria-label={brief.title}>
      {brief.options.map((option) => (
        <button
          key={option.label}
          type="button"
          className="brief-action pressable"
          title={option.detail}
          disabled={busy}
          onClick={() => onAct("pick", option.label, option.reply)}
        >
          {option.label}
        </button>
      ))}
      <button type="button" className="brief-action pressable" data-variant={choosing ? "quiet" : "primary"} disabled={busy} onClick={() => onAct("done")}>
        Done
      </button>
      {brief.session ? (
        <button type="button" className="brief-action pressable" data-variant={choosing ? "quiet" : undefined} onClick={() => onOpenSession(brief.session ?? "")}>
          Open chat
        </button>
      ) : null}
      <BriefRating verdict={brief.verdict} onRate={onRate} />
    </div>
  );
}

/** What can still be said of a handled brief: a plain Done undone, as it sent nothing, and the rating. */
function HandledActions({ brief, busy, onAct, onRate }: { readonly brief: BriefView; readonly busy: boolean; readonly onAct: OnAct; readonly onRate: OnRate }) {
  return (
    <div className="brief-actions" role="group" aria-label={brief.title}>
      {brief.answer === null ? (
        <button type="button" className="brief-action pressable" disabled={busy} onClick={() => onAct("undo")}>
          Undo
        </button>
      ) : null}
      <BriefRating verdict={brief.verdict} onRate={onRate} />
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

/** One brief in the flat list: a scannable row that opens its body and items in place. */
function BriefRow({
  brief,
  open,
  handled,
  busy,
  onToggle,
  onAct,
  onRate,
  onOpenSession
}: {
  readonly brief: BriefView;
  readonly open: boolean;
  readonly handled: boolean;
  readonly busy: boolean;
  readonly onToggle: () => void;
  readonly onAct: OnAct;
  readonly onRate: OnRate;
  readonly onOpenSession: (session: string) => void;
}) {
  const detailId = useId();
  const icon = handled ? "check" : KIND_ICON[brief.kind];

  return (
    <li className="brief-row" data-kind={brief.kind} data-tone={brief.tone} data-handled={handled || undefined} data-open={open || undefined}>
      <button
        type="button"
        className="brief-row-toggle pressable"
        aria-expanded={open}
        aria-controls={detailId}
        onClick={onToggle}
      >
        <span className="brief-mark" data-tone={brief.tone}>
          <Icon name={icon} size={15} />
        </span>
        <span className="brief-copy">
          <span className="brief-kind">{brief.label}</span>
          <span className="brief-title">{brief.title}</span>
          <BriefRowMeta brief={brief} handled={handled} />
        </span>
        <Icon name="chevronRight" size={12} className="brief-chevron" />
      </button>

      {handled ? null : (
        <>
          <BriefFacts facts={brief.facts} />
          <BriefActions brief={brief} busy={busy} onAct={onAct} onRate={onRate} onOpenSession={onOpenSession} />
        </>
      )}

      {open ? (
        <div id={detailId}>
          <BriefDetail brief={brief} />
          {handled ? <HandledActions brief={brief} busy={busy} onAct={onAct} onRate={onRate} /> : null}
        </div>
      ) : null}
    </li>
  );
}

const NO_BRIEFS: readonly BriefView[] = [];

function BriefEmpty({ nextAt }: { readonly nextAt: string | null }) {
  return (
    <section className="feed-group briefs" aria-label="Briefs">
      <p className="briefs-empty">
        <Icon name="checkCircle" size={14} />
        <span>Nothing else needs you{nextAt === null ? "" : ` · Next look at ${nextAt}`}</span>
      </p>
    </section>
  );
}

/**
 * Today's briefs as a flat, prioritized inbox: each open brief is one scannable row with its direct actions, and
 * opens its body and items in place. Handled briefs live in HandledBriefs, below the active work.
 */
export function BriefStage({
  view,
  initialBrief,
  now,
  busy,
  needsYou = 0,
  onAct,
  onRate,
  onOpenSession
}: {
  readonly view: DeskView | null;
  readonly initialBrief: string;
  readonly now: number;
  readonly busy: boolean;
  /** How many approvals also wait: with some, an empty briefs list draws nothing of its own. */
  readonly needsYou?: number;
  readonly onAct: (brief: string, action: BriefAction, choice?: string, reply?: string) => void;
  readonly onRate: (brief: string, verdict: BriefVerdict | null, note?: string) => void;
  readonly onOpenSession: (session: string) => void;
}) {
  const openBriefs = view === null ? NO_BRIEFS : view.briefs.filter((brief) => brief.status === "open");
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

  if (openBriefs.length === 0) {
    if (needsYou > 0) return null;

    return <BriefEmpty nextAt={nextLookLabel(view, now)} />;
  }

  return (
    <section className="feed-group briefs" aria-label="Briefs">
      <h2 className="feed-head">Briefs</h2>
      <ul className="brief-list">
        {openBriefs.map((brief) => (
          <BriefRow
            key={brief.id}
            brief={brief}
            open={expanded.has(brief.id)}
            handled={false}
            busy={busy}
            onToggle={() => toggle(brief.id)}
            onAct={(action, choice, reply) => onAct(brief.id, action, choice, reply)}
            onRate={(verdict, note) => onRate(brief.id, verdict, note)}
            onOpenSession={onOpenSession}
          />
        ))}
      </ul>
    </section>
  );
}

/** What today's briefs came to, folded away under the active list. */
export function HandledBriefs({
  view,
  initialBrief,
  busy,
  onAct,
  onRate
}: {
  readonly view: DeskView | null;
  readonly initialBrief: string;
  readonly busy: boolean;
  readonly onAct: (brief: string, action: BriefAction) => void;
  readonly onRate: (brief: string, verdict: BriefVerdict | null, note?: string) => void;
}) {
  const handled = view === null ? NO_BRIEFS : view.briefs.filter((brief) => brief.status === "done");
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
            busy={busy}
            onToggle={() => toggle(brief.id)}
            onAct={(action) => onAct(brief.id, action)}
            onRate={(verdict, note) => onRate(brief.id, verdict, note)}
            onOpenSession={() => undefined}
          />
        ))}
      </ul>
    </details>
  );
}
