import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { type AutomationAuthor, type AutomationDraft, failureWords, type TaskStatus } from "../../src/automations/contract";
import { briefFailures } from "../../src/automations/failures";
import { Briefs } from "../../src/dreaming/briefs";
import { HOUR, installIds, START, wired } from "../parity/automations/world";
import { storageOf } from "../parity/skills/storage";

/** A routine that starts failing says so once on the Desk, until it works again. */

const DRAFT: AutomationDraft = { title: "Release notes", prompt: "fetch them", cron: "0 9 * * *", at: null, model: null, machine: null, agent: null, chat: "1", gate: null };

async function routine(author: AutomationAuthor = "user", watch: number | null = null) {
  const time = { at: START };
  const { world, side } = wired({ now: () => time.at }, (deps) => deps);
  const briefs = new Briefs(storageOf(new DatabaseSync(":memory:")));
  briefFailures(world.feed, side, briefs);
  const saved = await world.in(() => side.create(author === "dream" ? { ...DRAFT, cron: null, at: START + HOUR } : DRAFT, author, watch));

  if ("refused" in saved) throw new Error(saved.refused);
  const source = `automation:${saved.id}`;
  let count = 0;

  return {
    world,
    side,
    briefs,
    source,
    /** One more run an hour on, ending `status`. */
    run: (status: TaskStatus, summary = "") => {
      time.at += HOUR;
      count += 1;
      const id = `run-${count}`;

      return world.in(() => {
        world.feed.create({ id, kind: "cloud", source, worker: "w", title: DRAFT.title, status: "working", session: null });
        world.feed.step(id, "Reading");
        world.feed.update(id, { status, summary });
      });
    },
    open: () => briefs.list(0).filter((brief) => brief.status === "open")
  };
}

describe("a routine's failure on the Desk", () => {
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    installIds();
  });

  afterAll(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("posts one brief for the first failure, none for those after it, and closes it once a run goes well", async () => {
    const one = await routine();
    await one.run("done", "All read");
    expect(one.open()).toEqual([]);

    await one.run("failed", "Failed: model_error: 400 The model refuses this prompt.");
    expect(one.open()).toMatchObject([{ kind: "alert", tone: "risk", title: "Release notes", label: "Routine failed", subtitle: "The model refused the request.", body: "Failed: model_error: 400 The model refuses this prompt." }]);
    const [first] = one.open();

    await one.run("failed", "Failed: again");
    expect(one.open().map((brief) => brief.id)).toEqual([first?.id]);

    await one.run("done", "All read");
    expect(one.open()).toEqual([]);

    await one.run("failed", "Failed: later");
    expect(one.open()).toHaveLength(1);
    expect(one.open()[0]?.id).not.toBe(first?.id);
  });

  it("one the user marked done stays done, also after a restart", async () => {
    const one = await routine("ky");
    await one.run("failed", "Failed: no");
    one.briefs.act(one.open()[0]?.id ?? "", null);
    briefFailures(one.world.feed, one.side, one.briefs);
    await one.run("failed", "Failed: no");
    await one.world.in(() => one.world.feed.cutOff("background"));
    expect(one.open()).toEqual([]);
  });

  it("a stopped run neither posts nor closes one", async () => {
    const one = await routine();
    await one.run("stopped", "Stopped");
    expect(one.open()).toEqual([]);
    await one.run("failed", "Failed: no");
    await one.run("stopped", "Stopped");
    expect(one.open()).toHaveLength(1);
  });

  it("a run its machine wouldn't take counts as one that failed", async () => {
    const one = await routine();
    await one.world.in(() => one.world.feed.create({ id: "refused", kind: "machine", source: one.source, worker: "mac", title: DRAFT.title, status: "failed", summary: "mac is off: the user is not letting it take new tasks.", session: null }));
    expect(one.open()).toMatchObject([{ subtitle: "The machine isn’t taking new tasks." }]);
  });

  it("a check-in or a watch posts none", async () => {
    for (const one of [await routine("dream"), await routine("ky", 7)]) {
      await one.run("failed", "Failed: no");
      expect(one.open()).toEqual([]);
    }
  });
});

describe("failureWords", () => {
  it.each([
    ["Failed: model_error: 400 The model refuses this prompt.", "The model refused the request."],
    ["Failed: provider: 429 rate limit exceeded", "The model was too busy or over its limit."],
    ["Failed: 529 overloaded_error", "The model was too busy or over its limit."],
    ["mac went offline", "The machine was offline."],
    ["mac is paused: the user is not letting it take new tasks.", "The machine isn’t taking new tasks."],
    ["Timed out after 5 min", "Timed out after 5 min."],
    ["timed out after 30s", "Timed out after 30s."],
    ["request timed out", "It timed out."],
    ["Cut off by a restart", "A restart cut it off."],
    ["Interrupted: the runner restarted. Send it a message to resume.", "A restart cut it off."],
    ["no tool gmail.search", "The run failed."],
    ["wrote 400 lines, then the disk was full", "The run failed."],
    ["", "The run failed."]
  ])("%s", (raw, words) => {
    expect(failureWords(raw)).toBe(words);
  });
});
