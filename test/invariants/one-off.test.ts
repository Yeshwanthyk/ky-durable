import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { AutomationDraft } from "../../src/automations/contract";
import { HOUR, installIds, START, wired } from "../parity/automations/world";

/** A one-off runs once, at its time or as soon after as it can, and is done only then. */

const DRAFT: AutomationDraft = { title: "Call", prompt: "call the school", cron: null, at: START + HOUR, model: null, machine: null, agent: null, chat: "1", gate: null };

interface Can {
  spend: boolean;
  gate: () => Promise<{ text: string; error: boolean }>;
}

const answer = (value: string | null) => ({ text: JSON.stringify({ status: "completed", execution: { ok: true, value } }), error: false });

async function oneOff(draft: Partial<AutomationDraft> = {}) {
  const time = { at: START };
  const can: Can = { spend: true, gate: async () => answer("news") };
  const { world, side, scheduler } = wired({ now: () => time.at }, (deps) => ({ ...deps, allows: () => can.spend, gate: () => can.gate() }));
  const saved = await world.in(() => side.create({ ...DRAFT, ...draft }, "user", null));

  if ("refused" in saved) throw new Error(saved.refused);
  const { id } = saved;

  return {
    can,
    id,
    side,
    world,
    scheduler,
    slot: `a-${id}-${(START + HOUR) / 1000}`,
    row: () => side.get(id),
    booked: async () => (await scheduler.list()).filter((each) => each.callback === "automation").map((each) => each.id),
    started: () => world.started.map((seen) => seen.task),
    at: (at: number) => {
      time.at = at;

      return world.in(() => scheduler.due());
    }
  };
}

describe("a one-off", () => {
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    installIds();
  });

  afterAll(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("held by the spend cap waits, and runs once there is room", async () => {
    const one = await oneOff();
    one.can.spend = false;
    await one.at(START + HOUR);
    expect(one.row()).toMatchObject({ status: "active", at: START + HOUR });
    expect(await one.booked()).toEqual([one.row()?.schedule_id]);

    one.can.spend = true;
    await one.at(START + 2 * HOUR);
    expect(one.started()).toEqual([one.slot]);
    expect(one.row()).toMatchObject({ status: "done", schedule_id: null });
    expect(await one.booked()).toEqual([]);
  });

  it("whose gate fails is tried again, and paused after three", async () => {
    const one = await oneOff({ gate: "check" });
    one.can.gate = async () => ({ text: "offline", error: true });
    await one.at(START + HOUR);
    await one.at(START + 2 * HOUR);
    expect(one.row()).toMatchObject({ status: "active", gate_errors: 2 });
    await one.at(START + 3 * HOUR);
    expect(one.row()).toMatchObject({ status: "paused", schedule_id: null });
    expect(await one.booked()).toEqual([]);
    expect(one.started()).toEqual([]);
  });

  it("whose gate finds nothing is done without a run", async () => {
    const one = await oneOff({ gate: "check" });
    one.can.gate = async () => answer(null);
    await one.at(START + HOUR);
    expect(one.row()?.status).toBe("done");
    expect(one.started()).toEqual([]);
  });

  it("run early by the user still runs at its own time", async () => {
    const one = await oneOff();
    await one.world.in(() => one.side.run(one.id));
    await one.at(START + 1_000);
    expect(one.started()).toHaveLength(1);
    expect(one.row()?.status).toBe("active");
    expect(await one.booked()).toEqual([one.row()?.schedule_id]);

    for (const { task } of one.world.started) one.world.feed.update(task, { status: "done" });

    await one.at(START + HOUR);
    expect(one.started().at(-1)).toBe(one.slot);
    expect(one.row()?.status).toBe("done");
  });

  it("paused, deleted or moved while its gate is checked does not start", async () => {
    for (const act of ["pause", "delete"] as const) {
      const one = await oneOff({ gate: "check" });
      one.can.gate = async () => {
        await one.side[act](one.id);

        return answer("news");
      };

      await one.at(START + HOUR);
      expect(one.started()).toEqual([]);
      expect(await one.booked()).toEqual([]);
    }

    const one = await oneOff({ gate: "check" });
    one.can.gate = async () => {
      await one.side.update(one.id, { at: START + 5 * HOUR });

      return answer("news");
    };

    await one.at(START + HOUR);
    expect(one.started()).toEqual([]);
    expect(one.row()).toMatchObject({ status: "active", at: START + 5 * HOUR });
    expect(await one.booked()).toEqual([one.row()?.schedule_id]);
  });

  it("can be edited as the form sends it, with cron and at together", async () => {
    const one = await oneOff();
    await one.world.in(() => one.side.update(one.id, { title: "Call them", cron: null, at: START + 2 * HOUR }));
    expect(one.row()).toMatchObject({ title: "Call them", cron: null, at: START + 2 * HOUR });
    await one.world.in(() => one.side.update(one.id, { cron: "0 9 * * *", at: null }));
    expect(one.row()).toMatchObject({ cron: "0 9 * * *", at: null });
  });

  it("that is done runs again once given a new time", async () => {
    const one = await oneOff();
    await one.at(START + HOUR);
    expect(one.row()?.status).toBe("done");
    await one.world.in(() => one.side.update(one.id, { cron: null, at: START + 3 * HOUR }));
    expect(one.row()?.status).toBe("active");
    expect(await one.booked()).toEqual([one.row()?.schedule_id]);
  });

  it("resumed twice at once keeps its booking", async () => {
    const one = await oneOff();
    await one.world.in(() => one.side.pause(one.id));
    await one.world.in(() => Promise.allSettled([one.side.resume(one.id), one.side.resume(one.id)]));
    expect(one.row()?.status).toBe("active");
    expect(await one.booked()).toEqual([one.row()?.schedule_id]);
  });

  it("edited twice at once is booked for the time kept", async () => {
    const one = await oneOff();
    await one.world.in(() => Promise.all([one.side.update(one.id, { at: START + 2 * HOUR }), one.side.update(one.id, { at: START + 5 * HOUR })]));
    const kept = one.row()?.at ?? 0;
    expect(await one.booked()).toContain(one.row()?.schedule_id);
    await one.at(kept - 1_000);
    expect(one.started()).toEqual([]);
    await one.at(kept);
    expect(one.started()).toHaveLength(1);
  });

  it("moved later does not run at a booking a cut-off resume left behind", async () => {
    const one = await oneOff();
    await one.world.in(() => one.side.pause(one.id));
    await one.scheduler.set(new Date(START + HOUR), "automation", { id: one.id });
    await one.world.in(() => one.side.update(one.id, { at: START + 5 * HOUR }));
    await one.world.in(() => one.side.resume(one.id));
    await one.at(START + HOUR);
    expect(one.started()).toEqual([]);
    await one.at(START + 5 * HOUR);
    expect(one.started()).toHaveLength(1);
  });
});

describe("a routine changed while its gate is checked", () => {
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    installIds();
  });

  afterAll(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const during = async (change: (one: Awaited<ReturnType<typeof oneOff>>) => Promise<void>) => {
    const one = await oneOff({ cron: "0 * * * *", at: null, gate: "check" });
    let changed = false;
    one.can.gate = async () => {
      if (!changed) {
        changed = true;
        await change(one);
      }

      return answer("news");
    };

    await one.at(START + HOUR);

    return one;
  };

  it("into a one-off runs at the one-off's time", async () => {
    const one = await during(async (each) => {
      await each.side.update(each.id, { cron: null, at: START + 5 * HOUR });
    });

    expect(await one.booked()).toEqual([one.row()?.schedule_id]);
    await one.at(START + 5 * HOUR);
    expect(one.started()).toContain(`a-${one.id}-${(START + 5 * HOUR) / 1000}`);
  });

  it("by a pause and resume, or to a new cron, keeps one next booking", async () => {
    const resumed = await during(async (each) => {
      await each.side.pause(each.id);
      await each.side.resume(each.id);
    });

    const moved = await during(async (each) => {
      await each.side.update(each.id, { cron: "30 * * * *" });
    });

    for (const one of [resumed, moved]) expect(await one.booked()).toEqual([one.row()?.schedule_id]);
  });
});
