import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { Briefs } from "../../src/dreaming/briefs";
import { briefsOf, LOOK_BRIEFS, type LookRow } from "../../src/dreaming/decide";
import { storageOf } from "../parity/skills/storage";

const NOW = 1_800_000_000_000;

describe("Briefs store", () => {
  it("stores structured briefs idempotently, orders by priority, acts, rates, and builds noise guidance", () => {
    const briefs = new Briefs(storageOf(new DatabaseSync(":memory:")));

    expect(
      briefs.post(
        {
          id: "brief:1",
          ref: "summary",
          kind: "summary",
          title: "A lease, an invoice and a deck",
          subtitle: "Nothing to sign or pay",
          facts: [
            { label: "Documents", value: "3" },
            { label: "Autopay", value: "Thu" }
          ],
          items: [
            { title: "Invoice 2291", detail: "$86.40, autopay on Thu", meta: "Thu" },
            { title: "Lease renewal", detail: "Same rent, nothing to sign", meta: "1 Jan" }
          ]
        },
        NOW
      )
    ).toBe(true);

    // Duplicate id is ignored.
    expect(
      briefs.post(
        {
          id: "brief:1",
          ref: "summary",
          kind: "summary",
          title: "Duplicate"
        },
        NOW + 1000
      )
    ).toBe(false);

    expect(
      briefs.post(
        {
          id: "brief:2",
          ref: "anticipation:7",
          kind: "alert",
          tone: "risk",
          label: "Clash",
          title: "Design review and the dentist",
          subtitle: "overlap from 3:00 to 3:30",
          options: [
            { label: "Thu 4:00 PM", reply: "Move design review to Thu 4:00 PM" },
            { label: "Fri 10:00 AM", reply: "Move design review to Fri 10:00 AM" }
          ]
        },
        NOW + 2000
      )
    ).toBe(true);

    expect(briefs.openCount(NOW - 86_400_000)).toBe(2);

    // Risk brief comes ahead of info brief.
    const listed = briefs.list(NOW - 86_400_000);
    expect(listed.map((brief) => brief.id)).toEqual(["brief:2", "brief:1"]);
    expect(listed[0]?.options).toHaveLength(2);
    expect(listed[1]?.items).toHaveLength(2);

    // Acting on a brief marks it done with the chosen answer.
    const acted = briefs.act("brief:2", "Thu 4:00 PM", NOW + 5000);
    expect(acted).toMatchObject({ id: "brief:2", status: "done", answer: "Thu 4:00 PM" });
    expect(briefs.openCount(NOW - 86_400_000)).toBe(1);

    // Handled brief stays visible in today's list so the user can review it.
    expect(briefs.list(NOW - 86_400_000).map((brief) => [brief.id, brief.status])).toEqual([
      ["brief:1", "open"],
      ["brief:2", "done"]
    ]);

    // Rating as noise feeds into guidance for future looks.
    expect(briefs.rate("brief:1", "noise", "Only tell me if an invoice is over $200")).toMatchObject({ verdict: "noise" });
    expect(briefs.guidance()).toContain("A lease, an invoice and a deck");
    expect(briefs.guidance()).toContain("Only tell me if an invoice is over $200");
  });
});

describe("an open brief", () => {
  it("leaves the Desk a day after it was posted, and is deleted with the old handled ones", () => {
    const DAY = 86_400_000;
    const db = new DatabaseSync(":memory:");
    const briefs = new Briefs(storageOf(db));
    briefs.post({ id: "brief:old", ref: "summary", kind: "summary", title: "Yesterday's papers" }, NOW);
    briefs.post({ id: "brief:new", ref: "map:1", kind: "alert", title: "A renewal" }, NOW + DAY);

    expect(briefs.list(NOW).map((brief) => brief.id)).toEqual(["brief:new", "brief:old"]);
    expect(briefs.list(NOW + 1).map((brief) => brief.id)).toEqual(["brief:new"]);

    briefs.post({ id: "brief:later", ref: "map:2", kind: "alert", title: "Another" }, NOW + 14 * DAY + 1);
    expect(db.prepare("SELECT id FROM ky_briefs ORDER BY at").all().map((row) => row.id)).toEqual(["brief:new", "brief:later"]);
  });
});

describe("briefsOf look selector", () => {
  it("picks brief rows for known refs and summaries, respects unwanted, deduplicates, and caps at LOOK_BRIEFS", () => {
    const context = {
      now: NOW,
      next: NOW + 3_600_000,
      known: new Set(["anticipation:1", "map:2", "anticipation:3", "anticipation:4", "anticipation:5", "anticipation:6"]),
      said: new Map(),
      unwanted: new Map([["anticipation:3", NOW - 1000]])
    };

    const rows: LookRow[] = [
      { ref: "summary", needed: "daily docs", current: "3 unread", action: "brief", kind: "summary", title: "3 summaries to read" },
      { ref: "anticipation:1", needed: "invite", current: "pending", action: "brief", kind: "decision", title: "Maya's invite" },
      { ref: "anticipation:1", needed: "dup", current: "pending", action: "brief", kind: "decision", title: "Duplicate ref" },
      { ref: "anticipation:3", needed: "unwanted", current: "same", action: "brief", kind: "alert", title: "Should be skipped" },
      { ref: "unknown:99", needed: "ghost", current: "none", action: "brief", kind: "alert", title: "Unknown ref" },
      { ref: "map:2", needed: "draft", current: "ready", action: "brief", kind: "draft", title: "Reply draft" },
      { ref: "anticipation:4", needed: "four", current: "now", action: "brief", kind: "alert", title: "Fourth" },
      { ref: "anticipation:5", needed: "five", current: "now", action: "brief", kind: "alert", title: "Fifth" },
      { ref: "anticipation:6", needed: "six", current: "now", action: "brief", kind: "alert", title: "Sixth over cap" }
    ];

    const picked = briefsOf(rows, context);
    expect(picked).toHaveLength(LOOK_BRIEFS);
    expect(picked.map((row) => row.ref)).toEqual(["summary", "anticipation:1", "map:2", "anticipation:4", "anticipation:5"]);
  });
});
