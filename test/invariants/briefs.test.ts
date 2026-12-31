import { DatabaseSync } from "node:sqlite";
import * as Option from "effect/Option";
import { describe, expect, it } from "vitest";
import { Briefs, outcomeLine } from "../../src/dreaming/briefs";
import { briefsOf, dayRow, LOOK_BRIEFS, type LookRow } from "../../src/dreaming/decide";
import { Surfaced } from "../../src/dreaming/surfaced";
import { NEVER_AGAIN } from "../../src/dreaming/contract";
import { Verdicts } from "../../src/dreaming/verdicts";
import { storageOf } from "../parity/skills/storage";

const NOW = 1_800_000_000_000;

describe("Briefs store", () => {
  it("stores structured briefs idempotently, orders by priority, and acts", () => {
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

  it("keeps a decision about a work map item past the day, and closes and reopens it with the item", () => {
    const briefs = new Briefs(storageOf(new DatabaseSync(":memory:")));
    const DAY = 86_400_000;
    const open = (at: number) => briefs.list(at).filter((brief) => brief.status === "open").map((brief) => brief.id);
    briefs.post({ id: "ask", ref: "map:1", kind: "decision", title: "When is it?" }, NOW);
    briefs.post({ id: "news", ref: "map:2", kind: "alert", title: "It moved" }, NOW);
    briefs.post({ id: "other", ref: "mail:3", kind: "decision", title: "Reply?" }, NOW);

    expect(open(NOW + DAY)).toEqual(["ask"]);
    briefs.settle("map:1", NOW + DAY);
    expect(open(NOW + DAY)).toEqual([]);
    briefs.unsettle("map:1", NOW + DAY + 1);
    expect(open(NOW + DAY)).toEqual([]);
    briefs.unsettle("map:1", NOW + DAY);
    expect(briefs.get("ask")).toMatchObject({ status: "open", at: NOW });
  });
});

describe("news on a thing the Desk shows already", () => {
  it("takes the open brief's place, and leaves handled ones and summaries alone", () => {
    const briefs = new Briefs(storageOf(new DatabaseSync(":memory:")));
    const post = (id: string, ref: string, at: number) => briefs.post({ id, ref, kind: "decision", title: id }, NOW + at);
    post("handled", "map:1", 0);
    briefs.act("handled", "Wed", NOW + 1);
    post("old", "map:1", 2);
    post("papers", "summary", 3);
    post("more-papers", "summary", 4);
    post("other", "map:2", 5);
    post("new", "map:1", 6);
    // The same post again, as a replayed look makes it, changes nothing.
    expect(post("new", "map:1", 7)).toBe(false);

    expect(new Set(briefs.list(NOW).map((brief) => brief.id))).toEqual(new Set(["handled", "papers", "more-papers", "other", "new"]));
  });
});

describe("what the user did with ky's briefs", () => {
  it("is what they answered, and the decisions and drafts they let lapse", () => {
    const DAY = 86_400_000;
    const briefs = new Briefs(storageOf(new DatabaseSync(":memory:")));
    const options = [{ label: "Tue 10:00", reply: "Tue" }, { label: "Wed 14:30", reply: "Wed" }];
    briefs.post({ id: "picked", ref: "map:1", kind: "decision", title: "Maya", options }, NOW);
    briefs.post({ id: "ticked", ref: "map:2", kind: "decision", title: "Ticked off" }, NOW);
    briefs.post({ id: "ignored", ref: "mail:3", kind: "decision", title: "Ignored" }, NOW);
    briefs.post({ id: "read", ref: "map:4", kind: "alert", title: "An alert asks for no answer" }, NOW);
    briefs.post({ id: "waiting", ref: "map:5", kind: "decision", title: "Still on the Desk" }, NOW + 2 * DAY);
    briefs.act("picked", "Wed 14:30", NOW + 1);
    briefs.act("ticked", null, NOW + 1);

    const outcomes = briefs.outcomes(NOW - DAY, NOW + DAY);
    expect(outcomes.map((brief) => brief.id)).toEqual(["picked", "ignored"]);
    expect(outcomes.map(outcomeLine)).toEqual([
      '- "Maya" (Decide, map:1): answered "Wed 14:30"; offered Tue 10:00, Wed 14:30',
      '- "Ignored" (Decide, mail:3): left unanswered until it lapsed'
    ]);
  });
});

describe("the user's say on a brief", () => {
  const world = () => {
    const db = new DatabaseSync(":memory:");

    return { db, briefs: new Briefs(storageOf(db)), surfaced: new Surfaced(storageOf(db)), verdicts: new Verdicts(storageOf(db)) };
  };

  it("moves ratings stored with the briefs over once: they keep counting, and moving them again changes nothing", () => {
    const { db, briefs, verdicts } = world();
    briefs.post({ id: "look:1:brief:map:4", ref: "map:4", kind: "summary", title: "Invoices" }, NOW);
    briefs.post({ id: "brief:chat:a", ref: "session:chat", kind: "alert", title: "The deck" }, NOW + 1);
    briefs.post({ id: "brief:chat:b", ref: "session:chat:b", kind: "alert", title: "Never rated" }, NOW + 2);
    // Briefs once shared their chat's ref.
    db.exec("UPDATE ky_briefs SET ref = 'session:chat' WHERE id = 'brief:chat:b'");
    db.exec("UPDATE ky_briefs SET verdict = 'noise', note = 'Only over $200' WHERE id = 'look:1:brief:map:4'");
    db.exec("UPDATE ky_briefs SET verdict = 'useful' WHERE id = 'brief:chat:a'");

    verdicts.adoptBriefs();
    const moved = verdicts.recent(9);
    expect(moved).toEqual([
      { item: "brief:chat:a", kind: "look", ref: "brief:chat:a", text: "The deck", verdict: "useful", reason: null, at: NOW + 1 },
      { item: "look:1:brief:map:4", kind: "look", ref: "map:4", text: "Invoices", verdict: "not-useful", reason: "Only over $200", at: NOW }
    ]);
    expect(briefs.get("brief:chat:b")?.ref).toBe("brief:chat:b");

    verdicts.adoptBriefs();
    expect(verdicts.recent(9)).toEqual(moved);

    // One taken back since stays gone, though a restart moves them again.
    verdicts.undo("brief:chat:a", "rating");
    verdicts.adoptBriefs();
    expect(verdicts.recent(9).map((row) => row.item)).toEqual(["look:1:brief:map:4"]);
  });

  it("keeps the newer rating when a brief was rated both before and after ratings moved", () => {
    const { db, briefs, surfaced, verdicts } = world();
    briefs.post({ id: "b", ref: "map:3", kind: "alert", title: "Three" }, NOW);
    db.exec("UPDATE ky_briefs SET verdict = 'noise' WHERE id = 'b'");
    surfaced.shown({ kind: "look", ref: "map:3", item: "b", text: "Three", expiresAt: NOW + 1 }, NOW);
    verdicts.judge(Option.some({ item: "b", verdict: "useful" }), NOW + 9);

    verdicts.adoptBriefs();
    expect(verdicts.recent(9)).toMatchObject([{ item: "b", verdict: "useful", at: NOW + 9 }]);
  });

  it("counts a Done apart from the ratings, which it never replaces", () => {
    const { surfaced, verdicts } = world();

    for (const item of ["a", "b"]) surfaced.shown({ kind: "look", ref: `map:${item}`, item, text: item, expiresAt: NOW + 1 }, NOW);
    verdicts.judge(Option.some({ item: "a", verdict: "not-useful" }), NOW);
    verdicts.done("a", NOW + 1);
    verdicts.done("b", NOW + 2);

    expect(verdicts.view(NOW + 3)).toEqual({ verdicts: [{ item: "a", text: "a", verdict: "not-useful", reason: null }], useful: 0, judged: 1 });
    expect(verdicts.recent(9).map((row) => row.item)).toEqual(["a"]);
    expect([...verdicts.unwanted(NOW).keys()]).toEqual(["map:a"]);
    expect(verdicts.since(0, "done", 9).map((row) => row.item)).toEqual(["b"]);

    // A rating after Done says more than Done did.
    verdicts.judge(Option.some({ item: "b", verdict: "useful" }), NOW + 3);
    expect(verdicts.since(0, "done", 9)).toEqual([]);
    expect(verdicts.recent(9).map((row) => row.item)).toEqual(["b", "a"]);
  });

  it("takes back a rating or a Done, each without touching the other", () => {
    const { surfaced, verdicts } = world();

    for (const item of ["a", "b"]) surfaced.shown({ kind: "look", ref: `map:${item}`, item, text: item, expiresAt: NOW + 1 }, NOW);
    verdicts.judge(Option.some({ item: "a", verdict: "not-useful" }), NOW);
    verdicts.done("b", NOW);

    verdicts.undo("a", "done");
    verdicts.undo("b", "rating");
    expect(verdicts.recent(9).map((row) => row.item)).toEqual(["a"]);
    expect(verdicts.since(0, "done", 9).map((row) => row.item)).toEqual(["b"]);

    verdicts.undo("a", "rating");
    verdicts.undo("b", "done");
    expect(verdicts.recent(9)).toEqual([]);
    expect([...verdicts.unwanted(0)]).toEqual([]);
    expect(verdicts.since(0, "done", 9)).toEqual([]);
  });

  it("keeps a never again past every window, until a 👍 on the same thing or an undo takes it back", () => {
    const { surfaced, verdicts } = world();
    const later = NOW + 400 * 86_400_000;
    const refs = () => verdicts.never().map((row) => row.item);

    for (const [item, ref] of [["a", "map:1"], ["a2", "map:1"], ["b", "map:2"], ["bare", "map:3"], ["s1", "summary"], ["s2", "summary"]] as const) {
      surfaced.shown({ kind: "look", ref, item, text: item, expiresAt: NOW + 1 }, NOW);
    }

    for (const item of ["a", "b", "s1"]) verdicts.judge(Option.some({ item, verdict: "not-useful", reason: NEVER_AGAIN }), NOW);
    verdicts.judge(Option.some({ item: "bare", verdict: "not-useful" }), NOW);
    expect(refs()).toEqual(["a", "b", "s1"]);

    // Old ratings go, never one of these; a later 👎 or a Done on the same thing takes nothing back.
    expect(verdicts.prune(later)).toBe(1);
    verdicts.done("a2", later);
    expect(refs()).toEqual(["a", "b", "s1"]);
    verdicts.judge(Option.some({ item: "a2", verdict: "not-useful" }), later);
    verdicts.judge(Option.some({ item: "s2", verdict: "useful" }), later);
    expect(refs()).toEqual(["a", "b", "s1"]);

    verdicts.judge(Option.some({ item: "a2", verdict: "useful" }), later + 1);
    verdicts.undo("b", "rating");
    expect(refs()).toEqual(["s1"]);
  });

  it("reopens a brief that was only ticked off, never one whose answer went to a chat", () => {
    const { briefs } = world();

    for (const id of ["ticked", "picked"]) briefs.post({ id, ref: id, kind: "decision", title: id }, NOW);
    briefs.act("ticked", null, NOW + 1);
    briefs.act("picked", "Wed 2:30 PM", NOW + 1);

    expect(briefs.reopen("ticked")).toMatchObject({ status: "open", answer: null });
    expect(briefs.reopen("picked")).toBeUndefined();
    expect(briefs.get("picked")).toMatchObject({ status: "done", answer: "Wed 2:30 PM" });
  });
});

describe("a Done taken back", () => {
  const HOUR = 3_600_000;

  it("leaves the brief on the Desk only until a day after it was posted, however often", () => {
    const briefs = new Briefs(storageOf(new DatabaseSync(":memory:")));
    briefs.post({ id: "a", ref: "a", kind: "alert", title: "A" }, NOW);

    for (const hour of [1, 20, 23]) {
      expect(briefs.act("a", null, NOW + hour * HOUR)?.at).toBe(NOW + hour * HOUR);
      expect(briefs.reopen("a")).toMatchObject({ status: "open", at: NOW });
    }

    expect(briefs.list(NOW + 1)).toEqual([]);
  });

  it("works on a database made before the posting time was kept", () => {
    const db = new DatabaseSync(":memory:");
    new Briefs(storageOf(db)).post({ id: "a", ref: "a", kind: "alert", title: "A" }, NOW);
    db.exec("ALTER TABLE ky_briefs DROP COLUMN posted_at");

    const briefs = new Briefs(storageOf(db));
    briefs.act("a", null, NOW + HOUR);
    expect(briefs.reopen("a")).toMatchObject({ status: "open", at: NOW });
  });
});

describe("briefsOf look selector", () => {
  it("still shows a summary after a 👎 on an earlier one: they share a ref, not a subject", () => {
    const row: LookRow = { ref: "summary", needed: "papers", current: "2 unread", action: "brief", kind: "summary", title: "Two papers" };
    const context = { now: NOW, next: null, known: new Set<string>(), said: new Map(), unwanted: new Map([["summary", NOW - 1000]]) };

    expect(briefsOf([row], context)).toEqual([row]);
  });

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

describe("the day at the head of the Desk", () => {
  const row = (ref: string, more: Partial<LookRow> = {}): LookRow => ({ ref, needed: "it", current: "", action: "brief", title: `About ${ref}`, ...more });

  it("is one row of its own, which the cap on briefs neither holds back nor counts", () => {
    const rows = [...Array.from({ length: LOOK_BRIEFS + 1 }, (_, index) => row(`brief:${index}`, { changed: "new" })), row("today")];
    const context = { now: NOW, next: null, known: new Set<string>(), said: new Map() };

    expect(dayRow(rows)?.ref).toBe("today");
    expect(briefsOf(rows, context)).toHaveLength(LOOK_BRIEFS);
    expect(briefsOf(rows, context).some((each) => each.ref === "today")).toBe(false);
    expect(dayRow([row("today", { title: " " }), row("today", { action: "skip" })])).toBeUndefined();
  });

  it("replaces the last one, even though it is a summary", () => {
    const briefs = new Briefs(storageOf(new DatabaseSync(":memory:")));
    const post = (id: string, at: number) => briefs.post({ id, ref: "today", kind: "summary", title: id }, at);
    post("morning", NOW);
    post("noon", NOW + 1);

    expect(briefs.list(NOW).map((each) => each.id)).toEqual(["noon"]);
  });

  it("keeps only times that are times, and an end that is after its start", () => {
    const briefs = new Briefs(storageOf(new DatabaseSync(":memory:")));
    const [at, end] = ["2027-01-15T15:00:00-08:00", "2027-01-15T16:00:00-08:00"];

    briefs.post(
      {
        id: "d",
        ref: "today",
        kind: "summary",
        title: "The day",
        items: [{ title: "Review", at, end }, { title: "Backwards", at: end, end: at }, { title: "Bill", at: "Saturday", end, usual: 5 }, { title: "Drive", at, end, type: "drive", usual: 18 }],
        facts: [{ label: "Mail", value: "41", read: 41, kept: 3 }, { label: "Slack", value: "signed out", tone: "risk" }]
      },
      NOW
    );

    expect(briefs.get("d")).toMatchObject({
      items: [{ title: "Review", at, end }, { title: "Backwards", at: end }, { title: "Bill" }, { title: "Drive", type: "drive", usual: 18 }],
      facts: [{ read: 41, kept: 3 }, { tone: "risk" }]
    });
    expect(briefs.get("d")?.items[1]).not.toHaveProperty("end");
    expect(briefs.get("d")?.items[2]).toEqual({ title: "Bill" });
  });
});
