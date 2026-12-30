import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { AutomationInfo } from "../../src/protocol.ts";
import type { LastRun } from "../../src/automations/contract.ts";
import type { BriefView, DeskView } from "../../src/dreaming/contract.ts";
import { AutomationsContext, Timeline } from "../../src/ui/Automations.tsx";
import { Desk } from "../../src/ui/Desk.tsx";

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

const ran = (status: LastRun["status"], finished_at: number | null): LastRun => ({ id: "run", status, finished_at, summary: "All quiet" });

const nothing = { providers: [], machines: [], specialists: [], chats: [], onAction: () => {}, onSave: async () => undefined, checkIns: true, onCheckIns: () => {} };

const timeline = (automations: readonly AutomationInfo[]) =>
  renderToStaticMarkup(
    createElement(
      AutomationsContext.Provider,
      { value: { ...nothing, automations } },
      createElement(Timeline, { now: NOW, zone: "UTC", busy: true, finished: null, onView: () => {}, onRun: () => false })
    )
  );

describe("today's timeline", () => {
  it("puts what is still to come under Later today, after what ran", () => {
    const html = timeline([routine("a", { last_run: ran("done", NOW - HOUR), next_run: NOW + HOUR })]);

    expect(html.match(/Later today/g)).toHaveLength(1);
    expect(html.indexOf("All quiet")).toBeLessThan(html.indexOf("Later today"));
    expect(html.indexOf("Later today")).toBeLessThan(html.indexOf("hourly"));
  });

  it("has no such heading with nothing to come", () => {
    expect(timeline([routine("a", { last_run: ran("done", NOW - HOUR) })])).not.toContain("Later today");
  });

  it("leaves a routine that runs now to Now", () => {
    expect(timeline([routine("a", { last_run: ran("working", null) })])).toBe("");
    const html = timeline([routine("a", { last_run: ran("working", null), next_run: NOW + HOUR })]);

    expect(html.match(/Routine a/g)).toHaveLength(1);
    expect(html).not.toContain("running");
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
    renderToStaticMarkup(createElement(Desk, { now: NOW, view: { pace: "balanced", looks: [], briefs, map, starts: [], next: null }, onOpen: () => {} }));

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
