import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { AutomationInfo } from "../../src/protocol.ts";
import type { LastRun } from "../../src/automations/contract.ts";
import type { DeskView } from "../../src/dreaming/contract.ts";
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
  const view: DeskView = {
    pace: "balanced",
    looks: [],
    briefs: [],
    map: [
      { id: 1, title: "Launch", state: "open", next: "Draft the announcement", by: "", updated_at: NOW },
      { id: 2, title: "Lease", state: "waiting", next: "", by: "", updated_at: NOW }
    ],
    events: [],
    starts: [],
    extra: { used: 0, most: 0 },
    next: null
  };

  const html = renderToStaticMarkup(createElement(Desk, { now: NOW, view, onOpen: () => {} }));

  it("says an item's next step once, on a row that doesn't open", () => {
    expect(html.match(/Draft the announcement/g)).toHaveLength(1);
    expect(html).not.toContain("<button");
    expect(html).not.toContain("aria-expanded");
  });

  it("has no word that reads as an Open button, and still says what waits", () => {
    expect(html).not.toContain(">Open<");
    expect(html).toContain("Waiting");
  });
});
