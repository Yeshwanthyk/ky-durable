import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { AutomationDraft } from "../../src/automations/contract";
import { HOUR, installIds, START, wired } from "../parity/automations/world";

/** Watches pause on Quiet, resume on leaving at their next normal slot, and never touch user-paused watches or plain automations. */

const MINUTE = 60_000;

const WATCH: AutomationDraft = {
  title: "Watch: CI",
  prompt: "Say how CI went.",
  cron: "*/15 * * * *",
  at: null,
  model: null,
  machine: null,
  agent: null,
  chat: "1",
  gate: "check"
};

const answer = (value: string) => ({ text: JSON.stringify({ status: "completed", execution: { ok: true, value } }), error: false });

async function setup() {
  const time = { at: START };
  let tick = 0;

  const { world, side, scheduler } = wired({ now: () => time.at }, (deps) => ({
    ...deps,
    gate: async () => answer(`state-${++tick}`)
  }));

  const create = async (draft: Partial<AutomationDraft>, watch: number | null) => {
    const saved = await world.in(() => side.create({ ...WATCH, ...draft }, watch === null ? "user" : "ky", watch));

    if ("refused" in saved) throw new Error(saved.refused);

    return saved.id;
  };

  const at = (when: number) => {
    time.at = when;

    return world.in(() => scheduler.due());
  };

  return { world, side, scheduler, create, at, setTime: (when: number) => void (time.at = when) };
}

describe("watches on Quiet", () => {
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    installIds();
  });

  afterAll(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("pauses active watches, skips missed fires while Quiet, and resumes at the next normal time without touching user-paused watches", async () => {
    const env = await setup();
    const active = await env.create({ title: "Watch: PR 1" }, 1);
    const userPaused = await env.create({ title: "Watch: PR 2" }, 2);
    const routine = await env.create({ title: "Daily brief", cron: "0 * * * *", gate: null }, null);

    await env.world.in(() => env.side.pause(userPaused));

    // Enter Quiet: active watch pauses; user-paused watch stays paused; plain routine stays active.
    await env.world.in(() => env.side.pauseWatches());
    expect(env.side.get(active)).toMatchObject({ status: "paused", schedule_id: null });
    expect(env.side.get(userPaused)).toMatchObject({ status: "paused", schedule_id: null });
    expect(env.side.get(routine)?.status).toBe("active");

    // Advance 2 hours + 7 minutes past 8 missed 15-minute slots while Quiet: watch never runs, routine still runs.
    const leaveAt = START + 2 * HOUR + 7 * MINUTE;
    await env.at(leaveAt);
    expect(env.world.started.filter((run) => run.task.startsWith(`a-${active}-`))).toEqual([]);
    expect(env.world.started.filter((run) => run.task.startsWith(`a-${routine}-`)).length).toBeGreaterThan(0);

    // Leave Quiet at +2h07m: active watch resumes for its next normal 15-minute slot (+2h15m), not immediately.
    await env.world.in(() => env.side.resumeWatches());
    expect(env.side.get(active)?.status).toBe("active");
    expect(env.side.get(userPaused)?.status).toBe("paused");

    const listed = await env.world.in(() => env.side.list(true));
    const resumed = listed.find((row) => row.id === active);
    const nextSlot = START + 2 * HOUR + 15 * MINUTE;
    expect(resumed?.next_run).toBe(nextSlot);

    // Due check right after leaving Quiet fires nothing (missed slots are not caught up).
    await env.at(leaveAt + MINUTE);
    expect(env.world.started.filter((run) => run.task.startsWith(`a-${active}-`))).toEqual([]);

    // At the next normal 15-minute slot, it fires once.
    await env.at(nextSlot);
    expect(env.world.started.filter((run) => run.task.startsWith(`a-${active}-`))).toHaveLength(1);
    expect(env.world.started.filter((run) => run.task.startsWith(`a-${userPaused}-`))).toEqual([]);
  });

  it("does not resume a quiet-paused watch that the user archived during Quiet", async () => {
    const env = await setup();
    const watch = await env.create({ title: "Watch: PR 3" }, 3);

    await env.world.in(() => env.side.pauseWatches());
    await env.world.in(() => env.side.archive(watch));
    await env.world.in(() => env.side.resumeWatches());

    expect(env.side.get(watch)?.status).toBe("archived");
  });
});
