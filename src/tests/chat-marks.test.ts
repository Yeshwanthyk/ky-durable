import { describe, expect, it } from "vitest";
import type { ChatRow, MachineInfo, TaskRow } from "../protocol";
import { askingChats, chatMark } from "../ui/chat-marks";

// SAFETY: the marks read only these fields of a task, a machine and a chat.
const task = (more: Partial<TaskRow>) => ({ kind: "cloud", source: "chat", worker: "helper", status: "working", chat: "a", ...more }) as TaskRow;

// SAFETY: as above.
const mac = (online: boolean) => ({ name: "mac", online }) as MachineInfo;

// SAFETY: as above.
const chat = (session: string, title: string) => ({ session, title }) as ChatRow;

const idle = { states: {}, approvals: [], tasks: [], machines: [] };

describe("a chat's mark in the sidebar", () => {
  it("is none while the chat is idle, or another one is busy", () => {
    expect(chatMark("a", idle)).toBeNull();
    expect(chatMark("a", { ...idle, states: { b: "working" }, approvals: [{ chat: "b" }], tasks: [task({ chat: "b" })] })).toBeNull();
  });

  it("is amber for an approval or a card, over anything else going on", () => {
    expect(chatMark("a", { ...idle, states: { a: "asking" } })).toBe("needs");
    expect(chatMark("a", { ...idle, states: { a: "working" }, approvals: [{ chat: "a" }] })).toBe("needs");
  });

  it("is red when the last turn failed, or its task's machine is offline", () => {
    const tasks = [task({ kind: "machine", worker: "mac", status: "queued" })];
    expect(chatMark("a", { ...idle, states: { a: "failed" } })).toBe("failed");
    expect(chatMark("a", { ...idle, tasks, machines: [mac(false)] })).toBe("failed");
    expect(chatMark("a", { ...idle, tasks, machines: [mac(true)] })).toBe("working");
  });

  it("turns while a turn or a task runs, but not for a routine's run or a finished task", () => {
    expect(chatMark("a", { ...idle, states: { a: "working" } })).toBe("working");
    expect(chatMark("a", { ...idle, tasks: [task({})] })).toBe("working");
    expect(chatMark("a", { ...idle, tasks: [task({ source: "automation:x" }), task({ status: "done" })] })).toBeNull();
  });
});

it("the Desk lists each chat with a card waiting, the main one first", () => {
  expect(askingChats({ a: "asking", b: "working", main: "asking" }, "main", [chat("a", "Flights"), chat("b", "Desks")])).toEqual([
    { session: "main", title: "Main chat" },
    { session: "a", title: "Flights" }
  ]);
});
