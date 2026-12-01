import { type PointerEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon, type IconName } from "../../chat-kit/Icon";
import type { BriefItem, BriefKind, BriefVerdict, BriefView, DeskView } from "../../protocol";
import { Markdown } from "../Markdown";
import { clock } from "../time";

const KIND_ICON: Readonly<Record<BriefKind, IconName>> = {
  decision: "clock",
  summary: "file",
  draft: "pencil",
  alert: "alert",
  started: "sparkle"
};

/** Format HH:MM (24h) as a friendly clock string like "1:00 PM". */
function formatLookTime(hhmm: string): string {
  const [h = 0, m = 0] = hhmm.split(":").map(Number);
  const date = new Date();
  date.setHours(h, m, 0, 0);

  return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(date);
}

/** Next scheduled look label for the "All done" footer ("I will look again at 1:00 PM"). */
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

/** Visual hero inside a brief card, tailored to its kind. */
function BriefVisual({
  brief,
  onOpenItem,
  onPickOption
}: {
  readonly brief: BriefView;
  readonly onOpenItem: (item: BriefItem) => void;
  readonly onPickOption: (optionIndex: number) => void;
}) {
  if (brief.kind === "summary") {
    const docs = brief.items.slice(0, 3);

    return (
      <div className="brief-hero brief-hero-folder" aria-label="Documents">
        <div className="brief-folder-papers">
          {(docs.length > 0 ? docs : [{ title: brief.label }]).map((doc, index) => (
            <button
              key={`${doc.title}-${index}`}
              type="button"
              className="brief-paper pressable"
              data-slot={index}
              onClick={() => onOpenItem(doc)}
            >
              <span className="brief-paper-title">{doc.title}</span>
              <span className="brief-paper-lines" aria-hidden />
            </button>
          ))}
        </div>
        <div className="brief-folder-pocket" aria-hidden />
      </div>
    );
  }

  if (brief.kind === "decision" && brief.options.length > 0) {
    return (
      <div className="brief-hero brief-hero-slots" data-tone={brief.tone}>
        <div className="brief-slots-head">
          <span>{brief.label}</span>
          <span>{brief.options.length} options</span>
        </div>
        <div className="brief-slots-grid" data-count={Math.min(3, brief.options.length)}>
          {brief.options.slice(0, 3).map((option, index) => {
            const picked = brief.status === "done" && brief.answer === option.label;

            return (
              <button
                key={option.label}
                type="button"
                className="brief-slot pressable"
                data-picked={picked || undefined}
                onClick={() => onPickOption(index)}
              >
                <span className="brief-slot-label">{option.label}</span>
                {option.detail ? <span className="brief-slot-detail">{option.detail}</span> : null}
                {picked ? <Icon name="check" size={12} /> : null}
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="brief-hero brief-hero-card" data-kind={brief.kind} data-tone={brief.tone}>
      <span className="brief-hero-badge">
        <Icon name={KIND_ICON[brief.kind]} size={18} />
      </span>
      {brief.status === "done" && brief.answer ? (
        <span className="brief-hero-done">
          <Icon name="check" size={13} />
          {brief.answer}
        </span>
      ) : (
        <span className="brief-hero-snippet">{brief.subtitle || brief.body.slice(0, 110) || brief.label}</span>
      )}
    </div>
  );
}

type BriefSheetProps = {
  readonly brief: BriefView;
  readonly focusedItem: BriefItem | null;
  readonly initialOption: number;
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly onAct: (action: "done" | "pick", choice?: string, reply?: string) => void;
  readonly onJudge: (verdict: "kept" | "discarded") => void;
  readonly onOpenSession: (session: string) => void;
  readonly onRate: (verdict: BriefVerdict, note?: string) => void;
};

/** Focused bottom sheet for picking an option, reading summary items, or judging started work. */
function BriefSheet({
  brief,
  focusedItem,
  initialOption,
  busy,
  onClose,
  onAct,
  onJudge,
  onOpenSession,
  onRate
}: BriefSheetProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [selected, setSelected] = useState(initialOption);
  const [inspecting, setInspecting] = useState<BriefItem | null>(focusedItem);

  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();

    return () => node?.close();
  }, []);

  const handled = brief.status === "done";
  const title = inspecting?.title ?? (handled ? brief.title : brief.cta || brief.title);

  return (
    <dialog
      ref={dialog}
      className="brief-sheet"
      aria-label={title}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) dialog.current?.close();
      }}
    >
      <div className="brief-sheet-head">
        {inspecting ? (
          <button type="button" className="icon-button pressable" aria-label="Back" onClick={() => setInspecting(null)}>
            <Icon name="arrowLeft" size={15} />
          </button>
        ) : (
          <span className="brief-sheet-icon">
            <Icon name={KIND_ICON[brief.kind]} size={15} />
          </span>
        )}
        <h2 className="brief-sheet-title">{title}</h2>
        <button type="button" className="icon-button pressable" aria-label="Close" onClick={() => dialog.current?.close()}>
          <Icon name="x" size={15} />
        </button>
      </div>

      <div className="brief-sheet-body" data-scroll>
        <BriefSheetContent brief={brief} inspecting={inspecting} selected={selected} onSelect={setSelected} onInspect={setInspecting} />
      </div>

      <div className="brief-sheet-foot">
        <BriefSheetActions
          brief={brief}
          inspecting={inspecting !== null}
          selected={selected}
          busy={busy}
          onBack={() => setInspecting(null)}
          onAct={onAct}
          onJudge={onJudge}
          onOpenSession={onOpenSession}
          onClose={() => dialog.current?.close()}
        />
        <BriefRating hidden={inspecting !== null} verdict={brief.verdict} onRate={onRate} />
      </div>
    </dialog>
  );
}

function BriefSheetContent({ brief, inspecting, selected, onSelect, onInspect }: {
  readonly brief: BriefView;
  readonly inspecting: BriefItem | null;
  readonly selected: number;
  readonly onSelect: (index: number) => void;
  readonly onInspect: (item: BriefItem) => void;
}) {
  if (inspecting) {
    return (
      <div className="brief-item-detail">
        {inspecting.meta ? <p className="brief-item-meta">{inspecting.meta}</p> : null}
        {inspecting.detail ? <p className="brief-item-lead">{inspecting.detail}</p> : null}
        {inspecting.body ? <Markdown source={inspecting.body} /> : null}
      </div>
    );
  }

  if (brief.options.length > 0) return <BriefOptions brief={brief} selected={selected} onSelect={onSelect} />;

  if (brief.items.length > 0) {
    return (
      <ul className="brief-summary-list">
        {brief.items.map((item, index) => (
          <li key={`${item.title}-${index}`}>
            <button type="button" className="brief-summary-row pressable" onClick={() => onInspect(item)}>
              <span className="brief-summary-icon">
                <Icon name="file" size={14} />
              </span>
              <span className="brief-summary-copy">
                <strong>{item.title}</strong>
                {item.detail ? <small>{item.detail}</small> : null}
              </span>
              {item.meta ? <span className="brief-summary-meta">{item.meta}</span> : null}
            </button>
          </li>
        ))}
      </ul>
    );
  }

  if (brief.body) {
    return (
      <div className="brief-sheet-markdown">
        <Markdown source={brief.body} />
      </div>
    );
  }

  return <p className="brief-item-lead">{brief.subtitle || brief.title}</p>;
}

function BriefOptions({ brief, selected, onSelect }: {
  readonly brief: BriefView;
  readonly selected: number;
  readonly onSelect: (index: number) => void;
}) {
  const handled = brief.status === "done";

  return (
    <div className="brief-option-list" role="radiogroup" aria-label={brief.title}>
      {brief.options.map((opt, index) => {
        const checked = handled ? opt.label === brief.answer : selected === index;

        return (
          <button
            key={opt.label}
            type="button"
            role="radio"
            aria-checked={checked}
            className="brief-option pressable"
            data-selected={checked || undefined}
            disabled={handled}
            onClick={() => onSelect(index)}
          >
            <span className="brief-option-label">{opt.label}</span>
            {opt.detail ? <span className="brief-option-detail">{opt.detail}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

function BriefSheetActions({ brief, inspecting, selected, busy, onBack, onAct, onJudge, onOpenSession, onClose }:
  Pick<BriefSheetProps, "brief" | "busy" | "onAct" | "onJudge" | "onOpenSession" | "onClose"> & {
    readonly inspecting: boolean;
    readonly selected: number;
    readonly onBack: () => void;
  }
) {
  const handled = brief.status === "done";
  const option = brief.options[selected];

  if (inspecting) return (
    <button type="button" className="brief-cta-btn pressable" onClick={onBack}>
      Back to summary
    </button>
  );

  if (handled) return null;

  if (brief.kind === "started") return (
    <div className="brief-sheet-split">
      <button
        type="button"
        className="brief-cta-btn pressable"
        disabled={busy}
        onClick={() => {
          onJudge("kept");

          if (brief.session) onOpenSession(brief.session);
        }}
      >
        Keep &amp; open
      </button>
      <button type="button" className="brief-secondary-btn pressable" disabled={busy} onClick={() => onJudge("discarded")}>
        Discard
      </button>
    </div>
  );

  if (option !== undefined) return (
    <button
      type="button"
      className="brief-cta-btn pressable"
      disabled={busy}
      onClick={() => onAct("pick", option.label, option.reply)}
    >
      {option.label}
    </button>
  );

  return (
    <div className="brief-sheet-split">
      <button type="button" className="brief-cta-btn pressable" disabled={busy} onClick={() => onAct("done")}>
        Done
      </button>
      {brief.session ? (
        <button
          type="button"
          className="brief-secondary-btn pressable"
          onClick={() => {
            onClose();
            onOpenSession(brief.session ?? "");
          }}
        >
          Open chat
        </button>
      ) : null}
    </div>
  );
}

function BriefRating({ hidden, verdict, onRate }: Pick<BriefSheetProps, "onRate"> & { readonly hidden: boolean; readonly verdict: BriefView["verdict"] }) {
  const [noting, setNoting] = useState(false);
  const [note, setNote] = useState("");

  if (hidden) return null;

  return verdict !== null ? (
    <p className="brief-rate-done">{verdict === "useful" ? "Marked useful." : "Noted for future looks."}</p>
  ) : noting ? (
    <form
      className="brief-rate-form"
      onSubmit={(event) => {
        event.preventDefault();
        onRate("noise", note.trim() || undefined);
        setNoting(false);
      }}
    >
      <input
        autoFocus
        value={note}
        maxLength={240}
        placeholder="Why was this unnecessary? (optional)"
        onChange={(event) => setNote(event.target.value)}
      />
      <button type="submit" className="brief-rate-pill pressable">
        Send
      </button>
    </form>
  ) : (
    <div className="brief-rate-row">
      <button type="button" className="brief-rate-pill pressable" onClick={() => onRate("useful")}>
        <Icon name="thumbUp" size={12} /> Useful
      </button>
      <button type="button" className="brief-rate-pill pressable" onClick={() => setNoting(true)}>
        <Icon name="thumbDown" size={12} /> Unnecessary
      </button>
    </div>
  );
}

function BriefTabs({ briefs, selected, counter, onSelect }: {
  readonly briefs: readonly BriefView[];
  readonly selected: string | undefined;
  readonly counter: string;
  readonly onSelect: (id: string) => void;
}) {
  return (
    <div className="today-pills-bar">
      <div className="today-pills" role="tablist" aria-label="Today's items">
        {briefs.map((brief) => {
          const isSelected = selected === brief.id;
          const isDone = brief.status === "done";

          return (
            <button
              key={brief.id}
              type="button"
              role="tab"
              aria-selected={isSelected}
              className="today-pill pressable"
              data-active={isSelected || undefined}
              data-done={isDone || undefined}
              onClick={() => onSelect(brief.id)}
            >
              <span className="today-pill-icon">
                <Icon name={KIND_ICON[brief.kind]} size={14} />
                {isDone ? (
                  <span className="today-pill-check" aria-label="Done">
                    <Icon name="check" size={9} />
                  </span>
                ) : null}
              </span>
              {isSelected ? (
                <>
                  <span className="today-pill-label">{brief.label}</span>
                  {!isDone ? <span className="today-pill-dot" aria-hidden /> : null}
                </>
              ) : null}
            </button>
          );
        })}
      </div>
      <span className="today-counter tabular">
        {counter}
      </span>
    </div>
  );
}

function neighboringBrief(briefs: readonly BriefView[], index: number, step: number): string | null {
  return briefs[(Math.max(0, index) + step + briefs.length) % briefs.length]?.id ?? null;
}

function BriefFacts({ facts }: { readonly facts: BriefView["facts"] }) {
  if (facts.length === 0) return null;

  return (
    <ul className="today-facts">
      {facts.map((fact, index) => (
        <li key={`${fact.label}-${index}`}>
          {fact.label ? <span className="today-fact-label">{fact.label}</span> : null}
          {fact.value ? <span className="today-fact-value">{fact.value}</span> : null}
        </li>
      ))}
    </ul>
  );
}

function BriefCarousel({ brief, multiple, onMove, onOpen }: {
  readonly brief: BriefView;
  readonly multiple: boolean;
  readonly onMove: (step: number) => void;
  readonly onOpen: (item: BriefItem | null, option: number) => void;
}) {
  const [dragX, setDragX] = useState(0);
  const drag = useRef<{ readonly id: number; readonly x0: number; readonly y0: number; locked: "none" | "x" | "y" } | null>(null);

  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0 || !multiple) return;

    if (event.target instanceof HTMLElement && event.target.closest("button, a, input, textarea")) return;
    drag.current = { id: event.pointerId, x0: event.clientX, y0: event.clientY, locked: "none" };
  };

  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    const activeDrag = drag.current;

    if (!activeDrag || activeDrag.id !== event.pointerId) return;
    const dx = event.clientX - activeDrag.x0;
    const dy = event.clientY - activeDrag.y0;

    if (activeDrag.locked === "none") {
      if (Math.hypot(dx, dy) < 10) return;

      if (Math.abs(dx) > Math.abs(dy) * 1.2) {
        activeDrag.locked = "x";
        event.currentTarget.setPointerCapture(event.pointerId);
      } else {
        activeDrag.locked = "y";

        return;
      }
    }

    if (activeDrag.locked === "x") setDragX(Math.max(-140, Math.min(140, dx)));
  };

  const endDrag = (event: PointerEvent<HTMLElement>) => {
    const activeDrag = drag.current;

    if (!activeDrag || activeDrag.id !== event.pointerId) return;
    drag.current = null;
    const dx = event.clientX - activeDrag.x0;
    setDragX(0);

    if (activeDrag.locked !== "x" || Math.abs(dx) < 56 || !multiple) return;
    const step = dx < 0 ? 1 : -1;
    onMove(step);
  };

  const subtitle = (brief.status === "done" ? brief.answer : "") || brief.subtitle;

  return (
    <div className="today-carousel">
      {multiple ? (
        <button
          type="button"
          className="today-nav today-nav-prev pressable"
          aria-label="Previous item"
          onClick={() => onMove(-1)}
        >
          <Icon name="arrowLeft" size={15} />
        </button>
      ) : null}
      <article
        className="today-card"
        data-done={brief.status === "done" || undefined}
        style={dragX === 0 ? undefined : { transform: `translate3d(${dragX}px, 0, 0)` }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        <BriefVisual
          brief={brief}
          onOpenItem={(item) => onOpen(item, 0)}
          onPickOption={(option) => onOpen(null, option)}
        />

        <div className="today-card-copy">
          <h2 className="today-card-title">{brief.title}</h2>
          {subtitle ? <p className="today-card-sub">{subtitle}</p> : null}
        </div>

        <BriefFacts facts={brief.facts} />

        <button
          type="button"
          className="brief-cta-btn pressable"
          onClick={() => onOpen(null, 0)}
        >
          <Icon name={KIND_ICON[brief.kind]} size={15} />
          {brief.status === "done" ? `View ${brief.label.toLowerCase()}` : brief.cta}
        </button>
      </article>
      {multiple ? (
        <button
          type="button"
          className="today-nav today-nav-next pressable"
          aria-label="Next item"
          onClick={() => onMove(1)}
        >
          <Icon name="chevronRight" size={16} />
        </button>
      ) : null}
    </div>
  );
}

const NO_BRIEFS: readonly BriefView[] = [];

function activeBriefIndex(briefs: readonly BriefView[], selectedId: string | null): number {
  const selected = briefs.findIndex((brief) => brief.id === selectedId);

  return selected >= 0 ? selected : briefs.findIndex((brief) => brief.status === "open");
}

function BriefEmpty({ nextAt, handled }: { readonly nextAt: string | null; readonly handled: number }) {
  const Tag = handled === 0 ? "section" : "div";

  const fallback = handled === 0
    ? "ky will brief you here when something comes up."
    : `${handled} ${handled === 1 ? "thing" : "things"} handled today.`;

  return (
    <Tag className="today-empty" aria-label={handled === 0 ? "Today's briefs" : undefined}>
      <div className="today-empty-mark" aria-hidden>
        <Icon name="checkCircle" size={28} />
      </div>
      <h2>Nothing else needs you</h2>
      <p>{nextAt ? `I will look again at ${nextAt}` : fallback}</p>
    </Tag>
  );
}

/**
 * Non-conversational "Today's work" carousel: top pill progress strip, focused visual card,
 * horizontal swipe & keyboard nav, 1-tap action sheet, and "All done · I will look again at HH:MM".
 */
export function BriefStage({
  view,
  initialBrief,
  now,
  busy,
  onAct,
  onJudge,
  onRate,
  onOpenSession
}: {
  readonly view: DeskView | null;
  readonly initialBrief: string;
  readonly now: number;
  readonly busy: boolean;
  readonly onAct: (brief: string, action: "done" | "pick", choice?: string, reply?: string) => void;
  readonly onJudge: (start: string, verdict: "kept" | "discarded") => void;
  readonly onRate: (brief: string, verdict: BriefVerdict, note?: string) => void;
  readonly onOpenSession: (session: string) => void;
}) {
  const briefs = view === null ? NO_BRIEFS : view.briefs;
  const openBriefs = briefs.filter((brief) => brief.status === "open");
  const handledCount = briefs.length - openBriefs.length;

  const [selectedId, setSelectedId] = useState<string | null>(initialBrief);

  const [sheet, setSheet] = useState<{ readonly briefId: string; readonly item: BriefItem | null; readonly option: number } | null>(null);

  const activeIndex = activeBriefIndex(briefs, selectedId);
  const active = briefs[activeIndex];
  const nextAt = nextLookLabel(view, now);

  useEffect(() => {
    if (sheet !== null || briefs.length < 2) return;

    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;

      if (event.target instanceof HTMLElement && event.target.closest("input, textarea, select, dialog")) return;

      const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;

      if (step !== 0) setSelectedId(neighboringBrief(briefs, activeIndex, step));
    };

    window.addEventListener("keydown", onKey);

    return () => window.removeEventListener("keydown", onKey);
  }, [briefs, activeIndex, sheet]);

  const handleAct = (brief: BriefView, action: "done" | "pick", choice?: string, reply?: string) => {
    setSheet(null);
    onAct(brief.id, action, choice, reply);
    const nextOpen = openBriefs.find((other) => other.id !== brief.id);
    setSelectedId(nextOpen ? nextOpen.id : null);
  };

  const handleJudge = (brief: BriefView, verdict: "kept" | "discarded") => {
    setSheet(null);
    onJudge(brief.id, verdict);
    const nextOpen = openBriefs.find((other) => other.id !== brief.id);
    setSelectedId(nextOpen ? nextOpen.id : null);
  };

  if (briefs.length === 0) return <BriefEmpty nextAt={nextAt} handled={0} />;

  return (
    <section className="today-stage" aria-label="Today's briefs">
      <BriefTabs
        briefs={briefs}
        selected={active?.id}
        counter={active ? `${activeIndex + 1} of ${briefs.length}` : `${handledCount} handled`}
        onSelect={setSelectedId}
      />

      {active === undefined ? (
        <BriefEmpty nextAt={nextAt} handled={handledCount} />
      ) : (
        <BriefCarousel
          brief={active}
          multiple={briefs.length > 1}
          onMove={(step) => setSelectedId(neighboringBrief(briefs, activeIndex, step))}
          onOpen={(item, option) => setSheet({ briefId: active.id, item, option })}
        />
      )}

      {sheet !== null && active !== undefined && sheet.briefId === active.id ? (
        <BriefSheet
          brief={active}
          focusedItem={sheet.item}
          initialOption={sheet.option}
          busy={busy}
          onClose={() => setSheet(null)}
          onAct={(action, choice, reply) => handleAct(active, action, choice, reply)}
          onJudge={(verdict) => handleJudge(active, verdict)}
          onOpenSession={onOpenSession}
          onRate={(verdict, note) => onRate(active.id, verdict, note)}
        />
      ) : null}
    </section>
  );
}
