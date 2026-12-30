import { describe, expect, it } from "vitest";
import type { MachineInfo, TaskRow } from "../protocol";
import { quietNote } from "../ui/task-progress";

const MINUTE = 60_000;

const now = 100 * MINUTE;

// SAFETY: the note reads only these fields of a task and a machine.
const task = (more: Partial<TaskRow>) =>
  ({ kind: "machine", worker: "mac", status: "queued", steps: [], created_at: now - 14 * MINUTE, started_at: null, updated_at: now, ...more }) as TaskRow;

// SAFETY: as above.
const mac = (online: boolean) => [{ name: "mac", online } as MachineInfo];

/** The line under a live task that isn't getting anywhere. */
describe("a task's quiet note", () => {
  it("says which offline machine a task waits for and how long, queued or cut off midway", () => {
    expect(quietNote(task({}), mac(false), now)).toBe("Waiting for mac · 14m");
    const cut = task({ status: "working", started_at: now - 30 * MINUTE, steps: [{ at: now - 5 * MINUTE, text: "Editing" }] });

    expect(quietNote(cut, mac(false), now)).toBe("Waiting for mac · 5m");
  });

  it("leaves the time out for the first minute", () => {
    expect(quietNote(task({ created_at: now - 1000 }), mac(false), now)).toBe("Waiting for mac");
  });

  it("says nothing of a queued task whose machine is online, or a finished one", () => {
    expect(quietNote(task({}), mac(true), now)).toBeNull();
    expect(quietNote(task({ status: "done" }), mac(false), now)).toBeNull();
  });
});
