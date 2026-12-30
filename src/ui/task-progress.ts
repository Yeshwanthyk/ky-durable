import type { MachineInfo, TaskRow } from "../protocol";
import { duration } from "./duration";
import { plain } from "./plain";
import { money } from "./Spend";
import { ago } from "./time";

/** How long a working task may go without a step before the card says it has gone quiet. */
const QUIET_AFTER_MS = 3 * 60_000;

export const isLive = (task: TaskRow) => task.status === "queued" || task.status === "working";

/** The newest step's text, without its markdown. */
const newestStep = (task: TaskRow) => plain(task.steps.at(-1)?.text ?? "");

/** What the task is doing now: its newest step, while it is live. */
export const currentStep = (task: TaskRow) => (isLive(task) ? newestStep(task) || undefined : undefined);

/** How long it has run: to now while it is live, to its finish once it is over. */
export function elapsed(task: TaskRow, now: number): string | null {
  if (task.started_at === null) return null;

  return duration((task.finished_at ?? now) - task.started_at);
}

/** Its machine is offline, so it cannot report until it comes back. */
export function offline(task: TaskRow, machines: readonly MachineInfo[]): boolean {
  return task.kind === "machine" && machines.some((machine) => machine.name === task.worker && !machine.online);
}

/** When the task last said anything: its newest step, else when it started. */
const heardAt = (task: TaskRow) => task.steps.at(-1)?.at ?? task.started_at ?? task.updated_at;

/** "Quiet for 4m" once a task has said nothing for a while. */
function quietFor(task: TaskRow, now: number): string | null {
  const silent = now - heardAt(task);

  return silent >= QUIET_AFTER_MS ? `Quiet for ${Math.floor(silent / 60_000)}m` : null;
}

/** "Waiting for mac · 14m": how long since the task was sent to its offline machine, or was last heard of from it. */
function waitingFor(task: TaskRow, now: number): string {
  const since = task.status === "queued" ? task.created_at : heardAt(task);

  return now - since < 60_000 ? `Waiting for ${task.worker}` : `Waiting for ${task.worker} · ${ago(since, now)}`;
}

/** A warning for a live task that isn't getting anywhere: its machine is offline, or it has said nothing for a while. */
export function quietNote(task: TaskRow, machines: readonly MachineInfo[], now: number): string | null {
  if (isLive(task) && offline(task, machines)) return waitingFor(task, now);

  return task.status === "working" ? quietFor(task, now) : null;
}

const turnsOf = (turns: number | null) => (turns === null ? null : `${turns} ${turns === 1 ? "turn" : "turns"}`);

const dollars = (cost: number | null) => (cost ? money(cost) : null);

/** What a finished task cost, quietly: how long, how many model turns, and how much, each its own token. */
export function spendParts(task: TaskRow, now: number): string[] {
  return [elapsed(task, now), turnsOf(task.turns), dollars(task.cost_usd)].filter((part) => part !== null);
}

/** Whether the task is a routine's fire here: its worker is the routine's id, which names no one. */
export const isRoutine = (task: TaskRow) => task.worker.startsWith("automation-");

/** Who does the task, as the topbar says it: a routine by its title. */
export const workerName = (task: TaskRow) => (isRoutine(task) ? plain(task.title) : task.worker);

/** The newest step of the work going on in the background, for the topbar: "webmac: Editing x.ts". */
export function backgroundLine(tasks: readonly TaskRow[]): string | null {
  const live = tasks.filter((task) => task.status === "working" && task.steps.length > 0);
  const newest = live.toSorted((a, b) => b.steps.at(-1)!.at - a.steps.at(-1)!.at)[0];

  if (newest === undefined) return null;

  const others = tasks.filter((task) => task.status === "working").length - 1;

  return `${workerName(newest)}: ${newestStep(newest)}${others > 0 ? ` · ${others} more` : ""}`;
}
