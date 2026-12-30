import type { ApprovalView } from "../approvals/contract";
import type { ChatRow, ChatStates, MachineInfo, TaskRow } from "../protocol";
import { isLive, offline } from "./task-progress";

/** What a chat's mark in the sidebar says: it waits on the user, it is stuck or failed, or it is working. */
export type ChatMark = "needs" | "failed" | "working";

export const MARK_WORDS: Record<ChatMark, string> = { needs: "Needs you", failed: "Stuck or failed", working: "Working" };

/** What the marks read: the same live things Activity's Now draws. */
type Going = {
  readonly states: ChatStates;
  readonly approvals: ReadonlyArray<Pick<ApprovalView, "chat">>;
  readonly tasks: readonly TaskRow[];
  readonly machines: readonly MachineInfo[];
};

/** The mark of the chat `session`, the user's own turn first; null while it is idle. A routine's run marks Routines, not a chat. */
export function chatMark(session: string, { states, approvals, tasks, machines }: Going): ChatMark | null {
  const state = states[session];

  if (state === "asking" || approvals.some((approval) => approval.chat === session)) return "needs";
  const live = tasks.filter((task) => task.chat === session && isLive(task) && !task.source.startsWith("automation:"));

  if (state === "failed" || live.some((task) => offline(task, machines))) return "failed";

  return state === "working" || live.length > 0 ? "working" : null;
}

/** The chats with a card waiting for the user's answer, the main one first: each a row on the Desk. */
export function askingChats(states: ChatStates, main: string, chats: readonly ChatRow[]): ReadonlyArray<{ readonly session: string; readonly title: string }> {
  return [{ session: main, title: "Main chat" }, ...chats.map(({ session, title }) => ({ session, title: title || "New chat" }))].filter(
    ({ session }) => states[session] === "asking"
  );
}
