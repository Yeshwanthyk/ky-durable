import type { Briefs } from "../dreaming/wiring";
import { AUTOMATION_SOURCE, type TaskRow, type TaskStatus } from "./contract";
import { FAILURE_REF, failureWords } from "./failure-words";
import type { TaskFeed } from "./tasks";
import type { Automations } from "./wiring";

type Routine = NonNullable<ReturnType<Automations["get"]>>;

const DAY_MS = 86_400_000;

// A run its machine wouldn't take never went, so it has no end.
const endOf = (run: TaskRow) => run.finished_at ?? run.created_at;

/** Whether a failed run is news: the run before it did not fail, and it isn't an old one first seen after a restart. */
const isNews = (run: TaskRow, before: TaskRow | undefined) => before?.status !== "failed" && endOf(run) >= Date.now() - DAY_MS;

/** Whether the user or ky made the routine to run for the user: not a check-in or a watch. */
const isUsers = (routine: Routine | undefined): routine is Routine => routine !== undefined && routine.created_by !== "dream" && routine.watch === null;

/** Posts one brief when a routine of the user's starts failing, and closes it when a run next goes well. */
export function briefFailures(feed: TaskFeed, automations: Pick<Automations, "get">, briefs: Briefs): void {
  const close = (ref: string) => {
    const open = briefs.list(0).find((brief) => brief.ref === ref && brief.status === "open");

    if (open !== undefined) briefs.act(open.id, null);
  };

  const post = (id: string, ref: string, run: TaskRow) => {
    const routine = automations.get(id);

    if (!isUsers(routine)) return;
    briefs.post({ id: `${ref}:${run.id}`, ref, kind: "alert", tone: "risk", label: "Routine failed", title: routine.title, subtitle: failureWords(run.summary), body: run.summary }, endOf(run));
  };

  // The feed tells of every step: only a run that changed state since is looked at.
  let seen: ReadonlyMap<string, TaskStatus> = new Map();

  feed.onChange((tasks) => {
    const runs = tasks.filter((task) => task.source.startsWith(AUTOMATION_SOURCE));
    const changed = runs.filter((run) => seen.get(run.id) !== run.status);
    seen = new Map(runs.map((run) => [run.id, run.status]));

    for (const source of new Set(changed.map((run) => run.source))) {
      const [run, before] = feed.recentFrom(source, 2);
      const id = source.slice(AUTOMATION_SOURCE.length);
      const ref = `${FAILURE_REF}${id}`;

      if (run?.status === "done") close(ref);

      if (run?.status === "failed" && isNews(run, before)) post(id, ref, run);
    }
  });
}
