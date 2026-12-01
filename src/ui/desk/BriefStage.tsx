import { type PointerEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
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
}: {
  readonly brief: BriefView;
  readonly focusedItem: BriefItem | null;
  readonly initialOption: number;
  readonly busy: boolean;
  readonly onClose: () => void;
  readonly onAct: (action: "done" | "pick", choice?: string, reply?: string) => void;
  readonly onJudge: (verdict: "kept" | "discarded") => void;
  readonly onOpenSession: (session: string) => void;
  readonly onRate: (verdict: BriefVerdict, note?: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [selected, setSelected] = useState(initialOption);
  const [inspecting, setInspecting] = useState<BriefItem | null>(focusedItem);
  const [noting, setNoting] = useState(false);
  const [note, setNote] = useState("");

  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();

    return () => node?.close();
  }, []);

  const handled = brief.status === "done";
  const option = brief.options[selected];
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
        {inspecting ? (
          <div className="brief-item-detail">
            {inspecting.meta ? <p className="brief-item-meta">{inspecting.meta}</p> : null}
            {inspecting.detail ? <p className="brief-item-lead">{inspecting.detail}</p> : null}
            {inspecting.body ? <Markdown source={inspecting.body} /> : null}
          </div>
        ) : brief.options.length > 0 ? (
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
                  onClick={() => setSelected(index)}
                >
                  <span className="brief-option-label">{opt.label}</span>
                  {opt.detail ? <span className="brief-option-detail">{opt.detail}</span> : null}
                </button>
              );
            })}
          </div>
        ) : brief.items.length > 0 ? (
          <ul className="brief-summary-list">
            {brief.items.map((item, index) => (
              <li key={`${item.title}-${index}`}>
                <button type="button" className="brief-summary-row pressable" onClick={() => setInspecting(item)}>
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
        ) : brief.body ? (
          <div className="brief-sheet-markdown">
            <Markdown source={brief.body} />
          </div>
        ) : (
          <p className="brief-item-lead">{brief.subtitle || brief.title}</p>
        )}
      </div>

      <div className="brief-sheet-foot">
        {inspecting ? (
          <button type="button" className="brief-cta-btn pressable" onClick={() => setInspecting(null)}>
            Back to summary
          </button>
        ) : handled ? null : brief.kind === "started" ? (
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
        ) : option !== undefined ? (
          <button
            type="button"
            className="brief-cta-btn pressable"
            disabled={busy}
            onClick={() => onAct("pick", option.label, option.reply)}
          >
            {option.label}
          </button>
        ) : (
          <div className="brief-sheet-split">
            <button type="button" className="brief-cta-btn pressable" disabled={busy} onClick={() => onAct("done")}>
              Done
            </button>
            {brief.session ? (
              <button
                type="button"
                className="brief-secondary-btn pressable"
                onClick={() => {
                  dialog.current?.close();
                  onOpenSession(brief.session ?? "");
                }}
              >
                Open chat
              </button>
            ) : null}
          </div>
        )}

        {inspecting ? null : brief.verdict !== null ? (
          <p className="brief-rate-done">{brief.verdict === "useful" ? "Marked useful." : "Noted for future looks."}</p>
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
        )}
      </div>
    </dialog>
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
  const briefs = useMemo(() => view?.briefs ?? [], [view]);
  const openBriefs = useMemo(() => briefs.filter((brief) => brief.status === "open"), [briefs]);
  const handledCount = briefs.length - openBriefs.length;

  const [selectedId, setSelectedId] = useState<string | null>(initialBrief || null);

  const [sheet, setSheet] = useState<{ readonly briefId: string; readonly item: BriefItem | null; readonly option: number } | null>(null);
  const [dragX, setDragX] = useState(0);
  const drag = useRef<{ readonly id: number; readonly x0: number; readonly y0: number; locked: "none" | "x" | "y" } | null>(null);

  const activeIndex = useMemo(() => {
    if (briefs.length === 0) return -1;

    if (selectedId !== null) {
      const found = briefs.findIndex((brief) => brief.id === selectedId);

      if (found >= 0) return found;
    }

    const firstOpen = briefs.findIndex((brief) => brief.status === "open");

    return firstOpen >= 0 ? firstOpen : -1;
  }, [briefs, selectedId]);

  const active = activeIndex >= 0 ? briefs[activeIndex] : undefined;
  const allDone = openBriefs.length === 0;
  const nextAt = nextLookLabel(view, now);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (sheet !== null || briefs.length < 2 || event.metaKey || event.ctrlKey || event.altKey) return;

      if (event.target instanceof HTMLElement && event.target.closest("input, textarea, select, dialog")) return;

      if (event.key === "ArrowRight") {
        const next = briefs[(Math.max(0, activeIndex) + 1) % briefs.length];

        if (next) setSelectedId(next.id);
      } else if (event.key === "ArrowLeft") {
        const prev = briefs[(Math.max(0, activeIndex) - 1 + briefs.length) % briefs.length];

        if (prev) setSelectedId(prev.id);
      }
    };

    window.addEventListener("keydown", onKey);

    return () => window.removeEventListener("keydown", onKey);
  }, [briefs, activeIndex, sheet]);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || briefs.length < 2) return;

    if (event.target instanceof HTMLElement && event.target.closest("button, a, input, textarea")) return;
    drag.current = { id: event.pointerId, x0: event.clientX, y0: event.clientY, locked: "none" };
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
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

  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    const activeDrag = drag.current;

    if (!activeDrag || activeDrag.id !== event.pointerId) return;
    drag.current = null;
    const dx = event.clientX - activeDrag.x0;
    setDragX(0);

    if (activeDrag.locked !== "x" || Math.abs(dx) < 56 || briefs.length < 2) return;
    const step = dx < 0 ? 1 : -1;
    const next = briefs[(Math.max(0, activeIndex) + step + briefs.length) % briefs.length];

    if (next) setSelectedId(next.id);
  };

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

  if (briefs.length === 0) {
    return (
      <section className="today-empty" aria-label="Today's briefs">
        <div className="today-empty-mark" aria-hidden>
          <Icon name="checkCircle" size={28} />
        </div>
        <h2>Nothing else needs you</h2>
        <p>{nextAt ? `I will look again at ${nextAt}` : "ky will brief you here when something comes up."}</p>
      </section>
    );
  }

  return (
    <section className="today-stage" aria-label="Today's briefs">
      <div className="today-pills-bar">
        <div className="today-pills" role="tablist" aria-label="Today's items">
          {briefs.map((brief) => {
            const isSelected = active?.id === brief.id;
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
                onClick={() => setSelectedId(brief.id)}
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
          {active ? `${activeIndex + 1} of ${briefs.length}` : `${handledCount} handled`}
        </span>
      </div>

      {active === undefined && allDone ? (
        <div className="today-empty">
          <div className="today-empty-mark" aria-hidden>
            <Icon name="checkCircle" size={28} />
          </div>
          <h2>Nothing else needs you</h2>
          <p>{nextAt ? `I will look again at ${nextAt}` : `${handledCount} ${handledCount === 1 ? "thing" : "things"} handled today.`}</p>
        </div>
      ) : active ? (
        <div className="today-carousel">
          {briefs.length > 1 ? (
            <button
              type="button"
              className="today-nav today-nav-prev pressable"
              aria-label="Previous item"
              onClick={() => {
                const prev = briefs[(Math.max(0, activeIndex) - 1 + briefs.length) % briefs.length];

                if (prev) setSelectedId(prev.id);
              }}
            >
              <Icon name="arrowLeft" size={15} />
            </button>
          ) : null}
          <article
            className="today-card"
            data-done={active.status === "done" || undefined}
            style={dragX === 0 ? undefined : { transform: `translate3d(${dragX}px, 0, 0)` }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
          >
            <BriefVisual
              brief={active}
              onOpenItem={(item) => setSheet({ briefId: active.id, item, option: 0 })}
              onPickOption={(option) => setSheet({ briefId: active.id, item: null, option })}
            />

            <div className="today-card-copy">
              <h2 className="today-card-title">{active.title}</h2>
              {active.status === "done" && active.answer ? (
                <p className="today-card-sub">{active.answer}</p>
              ) : active.subtitle ? (
                <p className="today-card-sub">{active.subtitle}</p>
              ) : null}
            </div>

            {active.facts.length > 0 ? (
              <ul className="today-facts">
                {active.facts.map((fact, index) => (
                  <li key={`${fact.label}-${index}`}>
                    {fact.label ? <span className="today-fact-label">{fact.label}</span> : null}
                    {fact.value ? <span className="today-fact-value">{fact.value}</span> : null}
                  </li>
                ))}
              </ul>
            ) : null}

            <button
              type="button"
              className="brief-cta-btn pressable"
              onClick={() => setSheet({ briefId: active.id, item: null, option: 0 })}
            >
              <Icon name={KIND_ICON[active.kind]} size={15} />
              {active.status === "done" ? `View ${active.label.toLowerCase()}` : active.cta}
            </button>
          </article>
          {briefs.length > 1 ? (
            <button
              type="button"
              className="today-nav today-nav-next pressable"
              aria-label="Next item"
              onClick={() => {
                const next = briefs[(Math.max(0, activeIndex) + 1) % briefs.length];

                if (next) setSelectedId(next.id);
              }}
            >
              <Icon name="chevronRight" size={16} />
            </button>
          ) : null}
        </div>
      ) : null}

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
