import type { MediaClip } from "../files/media";
import type { IconName } from "../chat-kit/Icon";

/** Scotty's conversation shape: turns of a prompt, a work log and an answer. */

export type Tool = {
  kind: "tool";
  id: string;
  name: string;
  category: "inspect" | "change" | "research" | "agent" | "run" | "other";
  summary: string;
  status: "running" | "done" | "failed";
  input: string;
  output: string;
  /** Images the tool returned, such as a browser screenshot, as data URLs. */
  images: string[];
  durationMs: number | null;
};

export type Item =
  | { kind: "text"; id: string; text: string; final: boolean }
  | { kind: "thinking"; id: string; text: string }
  | Tool
  | { kind: "notice"; id: string; text: string; tone: "info" | "error" }
  /** A specialist's own reply to the user's message, posted in the chat. */
  | { kind: "specialist"; id: string; from: string; text: string; failed: boolean };

/** Who a report is from, as its quiet line says it: "Ran routine · Daily weather". */
export type ReportFrom = {
  readonly verb: string;
  readonly icon: IconName;
  readonly name: string;
  /** Set when it says a routine's run failed: `name` is then the routine's title, and the turn's text its error. */
  readonly routineFailed?: true;
  /** Set on a subagent's: it hands its work to ky, whose reply follows, so it never opens by itself. */
  readonly handoff?: boolean;
};

export type Turn = {
  id: string;
  state: "completed" | "streaming" | "failed" | "aborted";
  user: string;
  /** Images the user sent with the prompt, as data URLs; a video's frames, which went to the model, are not among them. */
  images: string[];
  /** Voice notes and videos the user sent with the prompt (src/media.ts). */
  clips: readonly MediaClip[];
  /** Set when the turn was started by a report (a subagent, machine, automation, peer…), not the user. */
  from: ReportFrom | null;
  /** The machine task a report is from; its files show under the report. */
  task: string | null;
  /** The specialists the user's message went to, @'d or routed in a group chat; empty when it went to ky. */
  to: readonly string[];
  items: Item[];
  startedAt: string | null;
  endedAt: string | null;
  /** Set on ky's unasked post: its delivery id, which the user's 👍 or 👎 names. */
  post?: string;
  /**
   * Set on the first turn after the model's context started again: "summary" where pi compacted the chat above it
   * into `summary`, "reset" where the context was reset. The chat shows a divider above the turn.
   */
  divider?: "summary" | "reset";
  /** The compaction's summary, when `divider` is "summary". */
  summary?: string;
};
