import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AutomationInfo, TaskRow } from "../../src/protocol.ts";
import type { BriefView, DeskView } from "../../src/dreaming/contract.ts";
import { Activity } from "../../src/ui/ActivityTab.tsx";
import { AutomationsContext } from "../../src/ui/Automations.tsx";
import { Desk } from "../../src/ui/Desk.tsx";
import { setZone } from "../../src/ui/time.ts";

// Noon UTC, so every hour here falls on one day.
const NOW = Date.UTC(2026, 9, 16, 12);

const HOUR = 3_600_000;

const routine = (id: string, more: Partial<AutomationInfo>): AutomationInfo => ({
  id,
  title: `Routine ${id}`,
  prompt: "hi",
  cron: "0 * * * *",
  zone: "UTC",
  at: null,
  model: null,
  machine: null,
  agent: null,
  chat: "1",
  chat_label: "Main chat",
  gate: null,
  gate_checked_at: null,
  gate_note: null,
  gate_errors: 0,
  watch: null,
  post: false,
  created_by: "user",
  owner: "ky",
  status: "active",
  created_at: 0,
  updated_at: 0,
  runner_note: null,
  next_run: null,
  last_run: null,
  runs: [],
  ...more
});

const MINUTE = 60_000;

/** A task that last changed `ago` before NOW. */
const task = (title: string, status: TaskRow["status"], ago: number, more: Partial<TaskRow> = {}): TaskRow => ({
  id: title,
  kind: "cloud",
  source: title,
  worker: "helper",
  title,
  status,
  summary: "",
  steps: [],
  session: null,
  agent: null,
  model: null,
  chat: null,
  created_at: NOW - ago,
  updated_at: NOW - ago,
  started_at: NOW - ago,
  finished_at: status === "working" || status === "queued" ? null : NOW - ago,
  turns: null,
  cost_usd: null,
  ...more
});

const nothing = { providers: [], machines: [], specialists: [], chats: [], onAction: () => {}, onSave: async () => undefined, checkIns: true, onCheckIns: () => {} };

/** Activity at a glance as the words of its buttons, the lead's first. */
const glance = (tasks: readonly TaskRow[], automations: readonly AutomationInfo[] = []) => {
  const html = renderToStaticMarkup(
    createElement(
      AutomationsContext.Provider,
      { value: { ...nothing, automations } },
      createElement(Activity, { tasks, machines: [], now: NOW, onOpen: () => {}, onStop: () => {}, onStopAll: () => {} })
    )
  );

  return [...html.matchAll(/<button[^>]*>(.*?)<\/button>/g)].flatMap(([, inner = ""]) => {
    const words = inner.replaceAll(/<[^>]+>/g, " ").replaceAll(/\s+/g, " ").trim();

    return words === "" ? [] : [words];
  });
};

describe("Activity at a glance", () => {
  const running = task("Research", "working", 2 * MINUTE, { steps: [{ at: NOW, text: "Reading the docs" }] });
  const failed = task("Dreaming", "failed", 8 * HOUR);
  const done = [task("Digest", "done", HOUR), task("Mail", "done", 2 * HOUR)];
  const next = routine("a", { title: "Mail check", next_run: NOW + HOUR });

  beforeAll(() => setZone("UTC"));
  afterAll(() => setZone(null));

  it("leads with what runs, then a failure today, then the next run, then that nothing more comes", () => {
    expect(glance([...done, failed, running], [next])[0]).toBe("Research Reading the docs · 2m");
    expect(glance([...done, failed], [next])[0]).toBe("Dreaming Failed at 4:00 AM");
    expect(glance(done, [next])[0]).toBe("Mail check Next, at 1:00 PM");
    expect(glance(done, [{ ...next, next_run: NOW + 21 * HOUR }])[0]).toBe("Nothing more today Mail check tomorrow at 9:00 AM");
    expect(glance(done)[0]).toBe("Nothing more today");
  });

  it("gives the rest one line each, in order, and leaves out what leads or is empty", () => {
    expect(glance([...done, failed, running], [next]).slice(1)).toEqual(["Dreaming failed at 4:00 AM", "Next Mail check 1:00 PM", "Earlier 2 done today"]);
    expect(glance([...done, failed], [next]).slice(1)).toEqual(["Next Mail check 1:00 PM", "Earlier 2 done today"]);
    expect(glance(done, [next]).slice(1)).toEqual(["Earlier 2 done today"]);
    expect(glance([running])).toHaveLength(1);
    expect(glance([])).toEqual(["Nothing more today"]);
  });

  it("collapses several running and several failed to a count each, with Stop all", () => {
    const failures = [failed, task("Sweep", "failed", HOUR), task("Backup", "failed", HOUR)];
    const live = [running, task("Report", "queued", 0), task("Tidy", "working", MINUTE)];

    expect(glance([...done, ...failures, ...live], [next])).toEqual([
      "Tidy Working · 1m",
      "2 more running",
      "Stop all",
      "3 failed today",
      "Next Mail check 1:00 PM",
      "Earlier 2 done today"
    ]);
    expect(glance(failures)[0]).toBe("3 failed today Dreaming, Sweep, Backup");
  });

  it("keeps an earlier day's failure and a paused routine out of today", () => {
    expect(glance([task("Dreaming", "failed", 20 * HOUR)], [{ ...next, status: "paused" }])).toEqual(["Nothing more today", "Earlier"]);
  });
});

describe("Keeping track", () => {
  type Item = DeskView["map"][number];

  const item = (id: number, title: string, more: Partial<Item> = {}): Item => ({ id, title, state: "open", next: "", by: "", updated_at: NOW, ...more });

  const question = (id: number, more: Partial<BriefView> = {}): BriefView => ({
    id: `q${id}`,
    ref: `map:${id}`,
    session: null,
    kind: "decision",
    tone: "review",
    label: "Decide",
    title: "When is the second round?",
    subtitle: "So I can prepare you",
    body: "",
    cta: "",
    facts: [],
    options: [],
    items: [],
    at: NOW,
    status: "open",
    answer: null,
    verdict: null,
    reason: null,
    ...more
  });

  const draw = (map: readonly Item[], briefs: readonly BriefView[] = []) =>
    renderToStaticMarkup(createElement(Desk, { now: NOW, view: { pace: "balanced", looks: [], briefs, map, starts: [], next: null }, onOpen: () => {}, onView: () => {} }));

  it("says an item's next step once, on a row that doesn't open, and nothing about how it stands", () => {
    const html = draw([item(1, "Launch", { next: "Draft the announcement" }), item(2, "Lease", { state: "waiting" })]);

    expect(html.match(/Next: Draft the announcement/g)).toHaveLength(1);
    expect(html.match(/<button[^>]*aria-label="[^"]*"/g)?.map((button) => button.split("aria-label=")[1])).toEqual(['"Clear: Launch"', '"Clear: Lease"']);

    for (const gone of ["aria-expanded", ">Open<", "Waiting", "Updated"]) expect(html).not.toContain(gone);
  });

  it("says the day it is due whatever the zone, and that it has been quiet from a week on", () => {
    expect(draw([item(1, "Launch", { by: "2027-01-14" })])).toMatch(/by [^<]*14/);
    expect(draw([item(1, "Launch", { by: "before the trip" })])).toContain("by before the trip");
    expect(draw([item(1, "Launch", { updated_at: NOW - 6 * 24 * HOUR })])).not.toContain("quiet for");
    expect(draw([item(1, "Launch", { updated_at: NOW - 9 * 24 * HOUR })])).toContain("quiet for 9 days");
  });

  it("puts the item that asks first, with its question answered in the user's own words", () => {
    const html = draw([item(1, "Launch"), item(2, "Interview")], [question(2)]);

    expect(html.indexOf("Interview")).toBeLessThan(html.indexOf("Launch"));
    expect(html).toContain("When is the second round?");
    expect(html).toContain('aria-label="Your answer: When is the second round?"');
    expect(html).toContain(">Later</button>");
    expect(html).not.toContain(">Done</button>");
  });

  it("offers a question's options first, and the user's own words behind one button", () => {
    const html = draw([item(2, "Interview")], [question(2, { options: [{ label: "Thursday" }] })]);

    expect(html.indexOf(">Thursday</button>")).toBeLessThan(html.indexOf(">Something else…</button>"));
    expect(html).not.toContain("<form");
  });

  it("asks only what waits on the user: another brief about the item leaves its row alone", () => {
    expect(draw([item(2, "Interview", { next: "Prepare" })], [question(2, { kind: "alert" })])).not.toContain("When is the second round?");
  });

  it("says what the user answered until ky has moved the item since", () => {
    const answered = question(2, { status: "done", answer: "Thursday at 2" });

    expect(draw([item(2, "Interview", { next: "Ask", updated_at: NOW - HOUR })], [answered])).toContain("You said: Thursday at 2");
    expect(draw([item(2, "Interview", { next: "Prepare", updated_at: NOW + 1 })], [answered])).toContain("Next: Prepare");
  });

  it("is not there with nothing to keep track of", () => {
    expect(draw([])).toBe("");
  });
});
