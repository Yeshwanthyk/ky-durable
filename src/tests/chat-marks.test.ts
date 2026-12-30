import { describe, expect, it } from "vitest";
import type { MachineInfo, TaskRow } from "../protocol";
import { chatMark } from "../ui/chat-marks";

// SAFETY: the marks read only these fields of a task and a machine.
const task = (more: Partial<TaskRow>) => ({ kind: "cloud", source: "chat", worker: "helper", status: "working", chat: "a", ...more }) as TaskRow;
const mac = (online: boolean) => ({ name: "mac", online }) as MachineInfo;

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
