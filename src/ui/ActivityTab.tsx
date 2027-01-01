import { type KeyboardEvent, type MouseEvent, type ReactNode, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { AutomationInfo, MachineInfo, TaskRow } from "../protocol";
import { Icon } from "../chat-kit/Icon";
import { AutomationsContext } from "./Automations";
import { duration } from "./duration";
import { type Night, NightChanges, nightLabel, useLastNight } from "./LastNight";
import { OFFLINE_TITLE, OnlineContext } from "./online";
import { plain } from "./plain";
import { PanelRoutines } from "./RoutineList";
import { currentStep, isLive, offline, quietNote } from "./task-progress";
import { TaskPage } from "./Timeline";
import { ago, byDay, clockWords, dateWords, daysAgo, useZone } from "./time";

/** What Activity shows: the day at a glance, every routine, or the days so far. */
type Page = "today" | "routines" | "earlier";

/** How many days Earlier shows at first, today among them, and how many more each Show earlier adds. */
const DAYS = 7;

const TODAY = "Today";

const LAST_NIGHT = "Last night";

/** The day's tasks and the next run, as the glance reads them. */
type Glance = {
  /** Working, then queued, newest first: a new step never changes which one leads. */
  readonly live: readonly TaskRow[];
  readonly failed: readonly TaskRow[];
  readonly done: number;
  readonly next: { readonly title: string; readonly at: number } | null;
};

/** The soonest run of an active routine. */
function nextRun(automations: readonly AutomationInfo[]): Glance["next"] {
  const booked = automations.flatMap(({ status, title, next_run }) => (status === "active" && next_run !== null ? [{ title: plain(title), at: next_run }] : []));

  return booked.toSorted((a, b) => a.at - b.at)[0] ?? null;
}

function glanceAt(tasks: readonly TaskRow[], automations: readonly AutomationInfo[], now: number): Glance {
  const today = tasks.filter((task) => !isLive(task) && daysAgo(task.updated_at, now) <= 0);
  const waits = (task: TaskRow) => Number(task.status === "queued");

  return {
    live: tasks.filter(isLive).toSorted((a, b) => waits(a) - waits(b) || b.created_at - a.created_at),
    failed: today.filter((task) => task.status === "failed"),
    done: today.filter((task) => task.status === "done").length,
    next: nextRun(automations)
  };
}

/** Whether Earlier has anything to show. */
const hasPast = (tasks: readonly TaskRow[], night: Night) => night.rows.length > 0 || tasks.some((task) => !isLive(task));

/** When a run comes, after its title: "11:00 AM" today, else "tomorrow at 9:00 AM" or "Monday at 9:00 AM". */
function whenWords(at: number, now: number): string {
  const days = -daysAgo(at, now);

  if (days <= 0) return clockWords(at);
  const date = days === 1 ? "tomorrow" : dateWords(at, days < 7 ? { weekday: "long" } : { month: "short", day: "numeric" });

  return `${date} at ${clockWords(at)}`;
}

/** What a live task is doing, or that it has gone quiet or waits for its machine. */
function doing(task: TaskRow, machines: readonly MachineInfo[], now: number): string {
  const note = quietNote(task, machines, now);
  const step = currentStep(task);

  if (note !== null) return step && !offline(task, machines) ? `${note} · last: ${step}` : note;

  return step ?? (task.status === "queued" ? "Queued" : "Working");
}

/** How long a live task has run, coarse so it stays still: "34s", then "2m". */
function ranFor(task: TaskRow, now: number): string | null {
  if (task.started_at === null) return null;
  const ms = now - task.started_at;

  return ms < 60_000 ? duration(ms) : ago(task.started_at, now);
}

/** A live task's step and time on one line; a long step gives way and the time stays. */
function Progress({ task, machines, now }: { task: TaskRow; machines: readonly MachineInfo[]; now: number }) {
  const time = ranFor(task, now);

  return (
    <span className="activity-progress">
      <span>{doing(task, machines, now)}</span>
      {time === null ? null : <span>&nbsp;· {time}</span>}
    </span>
  );
}

/** Stop a working task, or cancel a queued one. */
function StopButton({ task, onStop }: { task: TaskRow; onStop: (task: string) => void }) {
  const online = useContext(OnlineContext);

  return (
    <button
      type="button"
      className="icon-button pressable activity-stop"
      aria-label={`Stop ${plain(task.title)}`}
      // A stop that landed later would stop whatever runs by then, so it waits for no connection.
      disabled={!online}
      title={!online ? OFFLINE_TITLE : task.status === "queued" ? "Cancel" : "Stop"}
      onClick={() => onStop(task.id)}
    >
      <Icon name="stop" size={14} />
    </button>
  );
}

/** The most pressing true thing, large, with one line under it. */
function Lead({ title, sub, tone, stop, onOpen }: { title: string; sub?: ReactNode; tone?: "failed" | "quiet"; stop?: ReactNode; onOpen: (event: MouseEvent) => void }) {
  return (
    <div className="activity-lead" data-tone={tone}>
      <button type="button" onClick={onOpen}>
        <span className="activity-lead-title">{title}</span>
        {sub === undefined ? null : <span className="activity-lead-sub">{sub}</span>}
      </button>
      {stop}
    </div>
  );
}

/** One line under the lead. */
function Line({ onOpen, children }: { onOpen: (event: MouseEvent) => void; children: ReactNode }) {
  return (
    <button type="button" className="activity-line" onClick={onOpen}>
      {children}
    </button>
  );
}

/** How many more run, which opens them, and a stop for every one. */
function MoreRunning({ count, onOpen, onStopAll }: { count: number; onOpen: () => void; onStopAll: () => void }) {
  const online = useContext(OnlineContext);

  return (
    <div className="activity-running">
      <Line onOpen={onOpen}>{count} more running</Line>
      <span aria-hidden="true">·</span>
      <button type="button" className="activity-line" disabled={!online} title={online ? undefined : OFFLINE_TITLE} onClick={onStopAll}>
        Stop all
      </button>
    </div>
  );
}

type Opens = { readonly onTask: (task: string) => void; readonly onRoutines: (event: MouseEvent) => void; readonly onEarlier: (...open: readonly string[]) => void };

/** The day's failure when there is just one. */
const loneOf = (failed: readonly TaskRow[]) => (failed.length === 1 ? failed[0] : undefined);

/** A lone failure opens its task; several open Earlier on today. */
const openFailed = (failed: readonly TaskRow[], { onTask, onEarlier }: Opens) => {
  const lone = loneOf(failed);

  return () => (lone ? onTask(lone.id) : onEarlier(TODAY));
};

/** Something running, else today's failures, else the next run today, else that nothing more comes today. */
function TheLead({ glance, machines, now, onStop, ...opens }: Opens & { glance: Glance; machines: readonly MachineInfo[]; now: number; onStop: (task: string) => void }) {
  const { live: [running], failed, next } = glance;

  if (running)
    return (
      <Lead
        title={plain(running.title)}
        sub={<Progress task={running} machines={machines} now={now} />}
        stop={<StopButton task={running} onStop={onStop} />}
        onOpen={() => opens.onTask(running.id)}
      />
    );

  if (failed.length > 0) {
    const lone = loneOf(failed);
    const title = lone ? plain(lone.title) : `${failed.length} failed today`;
    const sub = lone ? `Failed at ${clockWords(lone.updated_at)}` : [...new Set(failed.map((task) => plain(task.title)))].join(", ");

    return <Lead title={title} sub={sub} tone="failed" onOpen={openFailed(failed, opens)} />;
  }

  if (next !== null && daysAgo(next.at, now) >= 0) return <Lead title={next.title} sub={`Next, at ${clockWords(next.at)}`} onOpen={opens.onRoutines} />;

  return <Lead title="Nothing more today" sub={next === null ? undefined : `${next.title} ${whenWords(next.at, now)}`} tone="quiet" onOpen={opens.onRoutines} />;
}

/** Today's failures on one line, under a running task. */
function FailedLine({ failed, ...opens }: Opens & { failed: readonly TaskRow[] }) {
  const lone = loneOf(failed);

  return (
    <Line onOpen={openFailed(failed, opens)}>
      {lone ? (
        <>
          <span>{plain(lone.title)}</span> <em>failed</em> <i>at {clockWords(lone.updated_at)}</i>
        </>
      ) : (
        <>
          <em>{failed.length} failed</em> <i>today</i>
        </>
      )}
    </Line>
  );
}

/** The day at a glance: the lead, then at most one line each for the rest of what runs, what failed, what is next, and the days so far. */
function Today({
  glance,
  past,
  machines,
  now,
  onStop,
  onStopAll,
  ...opens
}: Opens & {
  glance: Glance;
  past: boolean;
  machines: readonly MachineInfo[];
  now: number;
  onStop: (task: string) => void;
  onStopAll: () => void;
}) {
  const { live, failed, done, next } = glance;

  return (
    <section aria-label={TODAY}>
      <TheLead glance={glance} machines={machines} now={now} onStop={onStop} {...opens} />
      <div className="activity-rest">
        {live.length > 1 ? <MoreRunning count={live.length - 1} onOpen={() => opens.onEarlier(TODAY)} onStopAll={onStopAll} /> : null}
        {live.length > 0 && failed.length > 0 ? <FailedLine failed={failed} {...opens} /> : null}
        {next !== null && live.length + failed.length > 0 ? (
          <Line onOpen={opens.onRoutines}>
            <i>Next</i> <span>{next.title}</span> <i>{whenWords(next.at, now)}</i>
          </Line>
        ) : null}
        {past ? (
          <Line onOpen={() => opens.onEarlier()}>
            {done > 0 ? (
              <>
                <i>Earlier</i> <span>{done} done today</span>
              </>
            ) : (
              <i>Earlier</i>
            )}
          </Line>
        ) : null}
      </div>
    </section>
  );
}

/** A day of Earlier: its name and what it came to; it opens in place. */
function Day({ label, count, open, onToggle, children }: { label: string; count: string; open: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <li>
      <button type="button" className="activity-day" aria-expanded={open} onClick={onToggle}>
        <span>{label}</span>
        <span className="tabular">{count}</span>
      </button>
      {open ? <ul className="activity-list">{children}</ul> : null}
    </li>
  );
}

/** When a finished task ended, and that it failed or was stopped. */
function Ended({ task }: { task: TaskRow }) {
  return (
    <span className="activity-ended tabular">
      {task.status === "failed" ? <em>failed </em> : task.status === "stopped" ? "stopped " : null}
      {clockWords(task.updated_at)}
    </span>
  );
}

/** One task of an opened day: its page behind it, and its Stop while it runs. */
function TaskLine({ task, machines, now, onTask, onStop }: { task: TaskRow; machines: readonly MachineInfo[]; now: number; onTask: (task: string) => void; onStop: (task: string) => void }) {
  return (
    <li className="activity-task">
      <button type="button" onClick={() => onTask(task.id)}>
        <span className="activity-task-title">{plain(task.title)}</span>
        {isLive(task) ? <Progress task={task} machines={machines} now={now} /> : <Ended task={task} />}
      </button>
      {isLive(task) ? <StopButton task={task} onStop={onStop} /> : null}
    </li>
  );
}

/** What a day came to: "20 · 1 failed"; before anything finished today, how many run. */
function countOf(tasks: readonly TaskRow[]): string {
  const finished = tasks.filter((task) => !isLive(task));
  const failed = finished.filter((task) => task.status === "failed").length;

  if (finished.length === 0) return `${tasks.length} running`;

  return failed === 0 ? `${finished.length}` : `${finished.length} · ${failed} failed`;
}

const RANK = { working: 0, queued: 1, failed: 2, done: 3, stopped: 3 } satisfies Record<TaskRow["status"], number>;

/** Which days are open and how many show, kept while a task opened from here is read. */
type Shown = { readonly open: readonly string[]; readonly days: number };

/** The days so far, one row each, with last night's changes after today. Show earlier adds older days until none are left. */
function Earlier({
  tasks,
  night,
  shown,
  onShown,
  onBack,
  now,
  ...task
}: {
  tasks: readonly TaskRow[];
  night: Night;
  shown: Shown;
  onShown: (shown: Shown) => void;
  onBack: () => void;
  machines: readonly MachineInfo[];
  now: number;
  onTask: (task: string) => void;
  onStop: (task: string) => void;
}) {
  const section = useRef<HTMLElement>(null);
  // What runs now is today's, whenever it last said something.
  const days = byDay(tasks, (each) => (isLive(each) ? now : each.updated_at), now).toSorted(([a], [b]) => Number(b === TODAY) - Number(a === TODAY));
  const today = days.filter(([label]) => label === TODAY);
  const before = days.filter(([label]) => label !== TODAY);

  // The keyboard's place moves here, so Escape goes back.
  useEffect(() => section.current?.focus({ preventScroll: true }), []);

  const toggle = (label: string) => ({
    open: shown.open.includes(label),
    onToggle: () => onShown({ ...shown, open: shown.open.includes(label) ? shown.open.filter((each) => each !== label) : [...shown.open, label] })
  });

  const row = ([label, rows]: [string, TaskRow[]]) => (
    <Day key={label} label={label} count={countOf(rows)} {...toggle(label)}>
      {rows
        .toSorted((a, b) => RANK[a.status] - RANK[b.status])
        .map((each) => (
          <TaskLine key={each.id} task={each} now={now} {...task} />
        ))}
    </Day>
  );

  const escape = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    onBack();
  };

  return (
    <section ref={section} className="activity-earlier" aria-label="Earlier" tabIndex={-1} onKeyDown={escape}>
      <button type="button" className="back-link pressable" onClick={onBack}>
        <Icon name="arrowLeft" size={14} />
        Today
      </button>
      <ul className="activity-days">
        {today.map(row)}
        {night.rows.length === 0 ? null : (
          <Day label={nightLabel(night.rows, now)} count={`${night.rows.length} ${night.rows.length === 1 ? "change" : "changes"}`} {...toggle(LAST_NIGHT)}>
            <NightChanges night={night} />
          </Day>
        )}
        {before.slice(0, shown.days - 1).map(row)}
      </ul>
      {before.length >= shown.days ? (
        <button type="button" className="activity-more" onClick={() => onShown({ ...shown, days: shown.days + DAYS })}>
          Show earlier
        </button>
      ) : null}
    </section>
  );
}

/** The task open over the page, by id so it stays live. Each page starts at its top, and Back from a task finds it where it was scrolled. */
function useOpened(page: Page) {
  const body = useRef<HTMLDivElement>(null);
  const [opened, setOpened] = useState<string | null>(null);
  const scrolled = useRef(0);

  useLayoutEffect(() => {
    body.current?.scrollTo({ top: opened === null ? scrolled.current : 0 });
  }, [opened, page]);

  const fromTop = () => {
    scrolled.current = 0;
  };

  const onTask = (id: string) => {
    scrolled.current = body.current?.scrollTop ?? 0;
    setOpened(id);
  };

  return { body, opened, fromTop, onTask, onClose: () => setOpened(null) };
}

/** A task's page, over the one that opened it. Its chat, when it has one, opens from there. */
function OpenedTask({ task, now, from, onBack, onOpen }: { task: TaskRow; now: number; from: string; onBack: () => void; onOpen: (session: string) => void }) {
  const session = task.kind === "cloud" ? task.session : null;

  // Opening the chat leaves the task: back on its page when the panel shows again.
  const openChat = (chat: string) => () => {
    onBack();
    onOpen(chat);
  };

  return <TaskPage task={task} now={now} from={from} onBack={onBack} onOpenChat={session === null ? undefined : openChat(session)} />;
}

// Activity: the day at a glance, and in its place, one at a time, every routine, the days so far, or one task.
export function Activity({
  tasks,
  machines,
  now,
  onOpen,
  onStop,
  onStopAll
}: {
  tasks: readonly TaskRow[];
  machines: readonly MachineInfo[];
  now: number;
  onOpen: (session: string) => void;
  onStop: (task: string) => void;
  onStopAll: () => void;
}) {
  useZone();
  const { automations } = useContext(AutomationsContext);
  const night = useLastNight();
  const [page, setPage] = useState<Page>("today");
  // A page a pointer opened glides in; one from the keyboard is simply there.
  const [glide, setGlide] = useState(false);
  const [shown, setShown] = useState<Shown>({ open: [], days: DAYS });
  const { body, opened, fromTop, onTask, onClose } = useOpened(page);
  const task = tasks.find((each) => each.id === opened);

  const show = (next: Page) => {
    fromTop();
    setPage(next);
  };

  const onEarlier = (...open: readonly string[]) => {
    setShown({ open, days: DAYS });
    show("earlier");
  };

  const onRoutines = (event: MouseEvent) => {
    setGlide(event.detail !== 0);
    show("routines");
  };

  if (task !== undefined)
    return (
      <div ref={body} className="panel-body" data-scroll>
        <OpenedTask key={task.id} task={task} now={now} from={page === "earlier" ? "Earlier" : TODAY} onBack={onClose} onOpen={onOpen} />
      </div>
    );

  if (page === "routines")
    return (
      <div ref={body} className="panel-body" data-scroll>
        <PanelRoutines glide={glide} tasks={tasks} now={now} onBack={() => show("today")} />
      </div>
    );

  return (
    <div ref={body} className="panel-body activity" data-scroll>
      {page === "earlier" ? (
        <Earlier tasks={tasks} night={night} shown={shown} onShown={setShown} onBack={() => show("today")} machines={machines} now={now} onTask={onTask} onStop={onStop} />
      ) : (
        <Today
          glance={glanceAt(tasks, automations, now)}
          past={hasPast(tasks, night)}
          machines={machines}
          now={now}
          onTask={onTask}
          onRoutines={onRoutines}
          onEarlier={onEarlier}
          onStop={onStop}
          onStopAll={onStopAll}
        />
      )}
    </div>
  );
}
