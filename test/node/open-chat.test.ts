import { describe, expect, it } from "vitest";
import type { TaskRow } from "../../src/protocol.ts";
import { openChat } from "../../src/ui/open-chat.ts";
import { backgroundLine } from "../../src/ui/task-progress.ts";

const task = (more: Partial<TaskRow> = {}): TaskRow => ({
  id: "t",
  kind: "cloud",
  source: "automation:ce3edb3d",
  worker: "automation-ce3edb3d",
  title: "Watch the lease",
  status: "working",
  summary: null,
  session: "s",
  agent: null,
  model: null,
  chat: null,
  turns: null,
  cost_usd: null,
  created_at: 1,
  updated_at: 1,
  started_at: 1,
  finished_at: null,
  steps: [{ at: 1, text: "gate" }],
  ...more
} as TaskRow);

describe("a routine in the top bar", () => {
  it("goes by its title while it runs behind another chat", () => {
    expect(backgroundLine([task()])).toBe("Watch the lease: gate");
  });

  it("goes by its title, said once, in its own chat", () => {
    expect(openChat("s", [], [task()])).toMatchObject({ speaker: "Watch the lease", where: "Routine" });
  });

  it("leaves a machine and a subagent their own names", () => {
    expect(backgroundLine([task({ worker: "webmac", source: "chat" })])).toBe("webmac: gate");
    expect(openChat("s", [], [task({ worker: "Researcher", source: "chat" })])).toMatchObject({ speaker: "Researcher", where: "Watch the lease" });
  });
});
