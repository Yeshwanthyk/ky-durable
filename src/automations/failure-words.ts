/** The `ref` of a failed routine's brief, before the routine's id. */
export const FAILURE_REF = "routine-failed:";

/** The routine a brief says failed; null for any other brief. */
export const failedRoutine = (ref: string): string | null => (ref.startsWith(FAILURE_REF) ? ref.slice(FAILURE_REF.length) : null);

const KINDS: ReadonlyArray<readonly [RegExp, string]> = [
  [/timed? ?out|ETIMEDOUT/i, "It timed out."],
  [/\boffline\b/i, "The machine was offline."],
  [/not letting it take new tasks/i, "The machine isn’t taking new tasks."],
  [/cut off by a restart|runner restarted/i, "A restart cut it off."],
  [/rate.?limit|too many requests|overloaded|usage limit|at capacity|credit balance|\b(429|529)\b/i, "The model was too busy or over its limit."],
  [/\bmodel (refuse[sd]|error)|refuses this prompt|invalid_request|content.?(policy|filter)/i, "The model refused the request."]
];

/** What went wrong in a run, in one plain sentence; the error itself is shown only when asked for. */
export function failureWords(error: string): string {
  const after = /timed? ?out after (\d+ ?[a-z]+)/i.exec(error)?.[1];

  if (after !== undefined) return `Timed out after ${after}.`;

  return KINDS.find(([kind]) => kind.test(error))?.[1] ?? "The run failed.";
}
