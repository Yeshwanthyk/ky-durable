import type { AutomationInfo } from "../protocol";

type Ordered = Pick<AutomationInfo, "status" | "next_run" | "runs">;

/** Whether its latest run failed: it needs a look until a run goes well. One that is over or archived is done with. */
export const failing = ({ status, runs }: Ordered) => (status === "active" || status === "paused") && runs[0]?.status === "failed";

/** Whether its latest run is under way or about to be. */
export const running = ({ runs }: Ordered) => runs[0]?.status === "working" || runs[0]?.status === "queued";

/** Failed first, then running, then the rest. */
const rankOf = (automation: Ordered) => (failing(automation) ? 0 : running(automation) ? 1 : 2);

/** When it runs next, or Infinity when it will not: paused, finished or not booked. */
const nextOf = (automation: Ordered) =>
  automation.status === "active" && automation.next_run !== null ? automation.next_run : Number.POSITIVE_INFINITY;

/** Failed first, then running; in each, the soonest next run first, and paused and finished ones last in the order they came. */
export function byNextRun<T extends Ordered>(automations: readonly T[]): T[] {
  return automations.toSorted((a, b) => {
    const rank = rankOf(a) - rankOf(b);

    if (rank !== 0) return rank;
    const [x, y] = [nextOf(a), nextOf(b)];

    return x === y ? 0 : x < y ? -1 : 1;
  });
}
