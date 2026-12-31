import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ApprovalView } from "../../src/approvals/contract.ts";
import type { ApprovalAction } from "../../src/approvals/contract.ts";
import type { BriefView, DeskView } from "../../src/dreaming/contract.ts";
import { ApprovalCards, ApprovalsContext, askOf, markAnswered, needingYou } from "../../src/ui/Approvals.tsx";
import type { AutomationInfo } from "../../src/protocol.ts";
import { RoutinesContext } from "../../src/ui/Automations.tsx";
import { DeskContext } from "../../src/ui/Desk.tsx";
import { Deck } from "../../src/ui/desk/Deck.tsx";
import { BriefStage, HandledBriefs } from "../../src/ui/desk/BriefStage.tsx";
import { DeskPage, needsYou } from "../../src/ui/desk/DeskPage.tsx";

/** Keys, taps and the leaving card are for the browser tests (test/web); here, what the page draws first. */
const ask = (id: string, more: Partial<ApprovalView> = {}): ApprovalView => ({
  id,
  kind: "executor",
  subject: "Gmail",
  summary: `Send the reply for ${id}.`,
  chat: `chat-${id}`,
  createdAt: 1,
  ...more
});

/** A Desk that hasn't answered and refuses everything. */
const never = () => Promise.reject(new Error("Not connected."));

const unread = { open: false, onView: never, onJudge: never, onTrack: never, onAct: never, onRate: never };

/** The Desk page, with `approvals` waiting across every chat and `waiting` tapped offline. */
const page = (approvals: readonly ApprovalView[], waiting: ReadonlyMap<string, ApprovalAction> = new Map(), live: DeskView | null = null, asking: ReadonlyArray<{ session: string; title: string }> = []) =>
  renderToStaticMarkup(
    createElement(
      ApprovalsContext.Provider,
      { value: { approvals, onDecide: async () => undefined, waiting } },
      createElement(DeskContext.Provider, { value: { ...unread, live } }, createElement(DeskPage, { now: 0, asking, onOpen: () => {}, onChats: () => {} }))
    )
  );

/** Chat `chat`'s approvals with their footer, as its thread draws them. */
const inChat = (chat: string, approvals: readonly ApprovalView[], waiting: ReadonlyMap<string, ApprovalAction> = new Map()) =>
  renderToStaticMarkup(
    createElement(ApprovalsContext.Provider, { value: { approvals, onDecide: async () => undefined, waiting, onOpenDesk: () => {} } }, createElement(ApprovalCards, { chat }))
  );

/** One Desk brief; open unless `more` says otherwise. */
const brief = (id: string, more: Partial<BriefView> = {}): BriefView => ({
  id,
  ref: `brief:${id}`,
  session: `session-${id}`,
  kind: "decision",
  tone: "review",
  label: "Decide",
  title: `Brief ${id}`,
  subtitle: "A quiet line under it",
  body: "",
  cta: "Choose an option",
  facts: [],
  options: [],
  items: [],
  at: 0,
  status: "open",
  answer: null,
  verdict: null,
  reason: null,
  ...more
});

/** The Desk as the page reads it, with only `briefs` filled in. */
const deskView = (briefs: readonly BriefView[], more: Partial<DeskView> = {}): DeskView => ({
  pace: "balanced",
  looks: ["08:00", "13:00", "18:00"],
  briefs,
  map: [],
  starts: [],
  next: null,
  ...more
});

/** The inbox of open briefs, rendered flat as the page draws it. */
const stage = (view: DeskView | null, props: { initialBrief?: string; receipts?: ReadonlyMap<string, readonly string[]>; automations?: readonly AutomationInfo[] } = {}) =>
  renderToStaticMarkup(
    createElement(RoutinesContext.Provider, { value: { automations: props.automations ?? [], onAction: () => {}, onOpen: () => {} } }, createElement(BriefStage, {
      view,
      tracked: new Set<string>(),
      initialBrief: props.initialBrief ?? "",
      busy: false,
      connected: true,
      heading: { current: null },
      receipts: props.receipts ?? new Map(),
      onAct: async () => null,
      onRate: async () => true,
      onClear: () => undefined,
      onUndo: () => undefined,
      onGone: () => undefined,
      onOpenSession: () => undefined
    }))
  );

/** Today's handled briefs, folded under the active list. */
const handled = (view: DeskView | null, initialBrief = "", receipts: readonly string[] = []) =>
  renderToStaticMarkup(
    createElement(HandledBriefs, {
      view,
      initialBrief,
      busy: false,
      receipts: new Map(receipts.map((id) => [id, []])),
      onUndo: () => undefined,
      onRate: async () => true
    })
  );

describe("a failed routine's brief", () => {
  const failed = brief("f", { ref: "routine-failed:r1", kind: "alert", tone: "risk", label: "Routine failed", title: "Fetch notes", subtitle: "The model refused the request.", body: "400 *raw* error" });

  // SAFETY: the brief reads only a routine's id, status and latest run.
  const routine = (status: AutomationInfo["status"]) => ({ id: "r1", title: "Fetch notes", status, runs: [] as AutomationInfo["runs"] }) as AutomationInfo;

  it("offers the run again, the routine and the error, and keeps the error as it came", () => {
    const html = stage(deskView([failed]), { automations: [routine("active")] });

    for (const words of ["The model refused the request.", "Run again", "Open routine", "Show error", "Done"]) expect(html).toContain(words);
    expect(stage(deskView([failed]), { initialBrief: "f", automations: [routine("active")] })).toContain("400 *raw* error");
  });

  it("runs no routine that is paused, and opens none that is gone", () => {
    const paused = stage(deskView([failed]), { automations: [routine("paused")] });

    expect(paused).toContain("Open routine");
    expect(paused).not.toContain("Run again");
    expect(stage(deskView([failed]))).not.toContain("Open routine");
  });
});

describe("the Desk's greeting", () => {
  it("counts what needs the user in words while there are few", () => {
    expect([0, 1, 4, 12].map(needsYou)).toEqual(["Nothing needs you", "One thing needs you", "Four things need you", "12 things need you"]);
  });
});

describe("the deck", () => {
  it("holds what the user can answer from any chat: not one lapsed, put off, or a browser hand-off", () => {
    const all = [ask("a"), ask("lapsed", { lapsedAt: 2 }), ask("later"), ask("handoff", { kind: "browser-handoff" }), ask("b")];

    expect(needingYou(all, new Set([askOf(ask("later"))]), new Map(), new Set()).map((approval) => approval.id)).toEqual(["a", "b"]);
  });

  it("leaves out one tapped offline and one just answered on the page", () => {
    const all = [ask("a"), ask("offline"), ask("answered"), ask("b")];

    expect(needingYou(all, new Set(), new Map([["offline", "accept"]]), new Set([askOf(ask("answered"))])).map((approval) => approval.id)).toEqual(["a", "b"]);
  });

  it("shows the first card as 1 of all, with two edges behind it at most", () => {
    const deck = ["a", "b", "c", "d"].map((id) => ask(id));
    const html = renderToStaticMarkup(createElement(Deck, { deck }));

    expect(html).toContain("Send the reply for a.");
    expect(html).not.toContain("Send the reply for b.");
    expect(html).toContain("1 of 4");
    expect(html).toContain('data-behind="2"');
  });

  it("shows no position or edges for a single card", () => {
    const html = renderToStaticMarkup(createElement(Deck, { deck: [ask("a")] }));

    expect(html).not.toContain(" of 1");
    expect(html).toContain('data-behind="0"');
  });
});

describe("the Desk page", () => {
  it("greets with the count and puts the deck first", () => {
    const html = page([ask("x"), ask("y")]);

    expect(html).toContain("Two things need you");
    expect(html).toContain('aria-label="Only you can decide"');
  });

  it("counts a chat with a card waiting, one row each with the way to it", () => {
    const html = page([ask("x")], new Map(), null, [{ session: "s1", title: "Subscriptions" }]);

    expect(html).toContain("Two things need you");
    expect(html).toContain('aria-label="Open chat: Subscriptions"');
  });

  it("draws nothing for an empty deck", () => {
    expect(renderToStaticMarkup(createElement(Deck, { deck: [] }))).toBe("");
  });

  it("leaves an approval tapped offline out of the deck and the greeting", () => {
    const html = page([ask("x"), ask("y")], new Map([["x", "accept"]]));

    expect(html).toContain("One thing needs you");
    expect(html).not.toContain("Send the reply for x.");
    expect(html).toContain("Send the reply for y.");
  });

  it("counts what was just answered on the page as gone, until a refusal puts it back", () => {
    markAnswered(ask("x"), true);
    expect(page([ask("x"), ask("y")])).toContain("One thing needs you");
    markAnswered(ask("x"), false);
    expect(page([ask("x"), ask("y")])).toContain("Two things need you");
  });

  it("counts a new ask again when the server reuses an answered approval's id", () => {
    markAnswered(ask("again"), true);
    expect(page([ask("again")])).not.toContain("Send the reply for again.");
    expect(page([ask("again", { createdAt: 2 })])).toContain("Send the reply for again.");
    markAnswered(ask("again"), false);
  });

  it("counts as the chat does: its \"x of y\" and \"more in other chats\" leave out the same ones the greeting does", () => {
    const all = [ask("a", { chat: "main" }), ask("handoff", { chat: "car", kind: "browser-handoff" }), ask("offline", { chat: "car" }), ask("b", { chat: "car" })];
    const waiting = new Map<string, ApprovalAction>([["offline", "decline"]]);

    expect(page(all, waiting)).toContain("Two things need you");
    expect(inChat("main", all, waiting)).toContain(">1 of 2<");
    expect(inChat("main", all, waiting)).toContain("1 more waiting in other chats");
  });

  it("heads the page with the day, focusable, and announces changes to the count beside it", () => {
    const html = page([ask("x")]);

    expect(html).toMatch(/<h1 tabindex="-1">(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day<\/h1>/);
    expect(html).toContain('<p class="desk-count" aria-live="polite">One thing needs you</p>');
  });

  it("is all clear when nothing waits: no deck, and it says so", () => {
    const html = page([ask("gone", { lapsedAt: 3 })], new Map(), deskView([]));

    expect(html).toContain("Nothing needs you");
    expect(html).not.toContain("Only you can decide");
  });

  it("says when ky looks again beside the count, and why when it booked that look", () => {
    const booked = page([], new Map(), deskView([], { next: { at: 60_000, why: "The bank replies by then" } }));

    expect(booked).toMatch(/Nothing needs you · ky looks again at [^<"]*: The bank replies by then</);
    expect(page([], new Map(), deskView([]))).toMatch(/Nothing needs you · ky looks again at (8:00 AM|1:00 PM|6:00 PM)</);
    expect(page([], new Map(), deskView([], { looks: [] }))).toContain(">Nothing needs you<");
    expect(page([], new Map(), deskView([brief("a", { status: "done" })], { looks: [] }))).toContain(">All done · 1 handled<");
  });

  it("asks about a tracked item once, as a story, and counts it", () => {
    const tracked = { id: 7, title: "Interview", state: "waiting" as const, next: "", by: "", updated_at: 0 };
    const html = page([], new Map(), deskView([brief("q", { ref: "map:7" }), brief("b")], { map: [tracked] }));

    expect(html).toContain("Two things need you");
    expect(html.match(/<h3>Brief q</g)).toHaveLength(1);
    expect(html).not.toContain("track-ask");
    expect(html).toContain("Keeping track");
  });

  it("opens with the day as ky last read it, which asks nothing itself", () => {
    const day = brief("d", { ref: "today", kind: "summary", title: "Nothing until dinner", body: "The mail can wait.", facts: [{ label: "Mail", value: "12 messages", read: 12, kept: 2 }] });
    const html = page([], new Map(), deskView([day, brief("b")]));

    expect(html).toContain("One thing needs you");
    expect(html.match(/Nothing until dinner/g)).toHaveLength(1);
    expect(html.indexOf("Nothing until dinner")).toBeLessThan(html.indexOf("Brief b"));
    expect(html).toContain("The mail can wait.");
    expect(html).toContain("Mail ky read");
  });

  it("says it is loading, not that nothing needs the user, until ky has answered", () => {
    const html = page([]);

    expect(html).toContain("Loading…");
    expect(html).not.toContain("needs you");
  });

  it("is one page: no Today | Activity toggle, and the count and Check now stay beside the day", () => {
    const html = page([ask("x")]);

    expect(html).not.toContain('aria-label="Desk view"');
    expect(html).not.toContain('role="tablist"');
    expect(html).not.toContain(">Activity<");
    expect(html).toContain("mast-side");
  });
});

describe("the briefs inbox", () => {
  it("draws open briefs as stories with direct actions, the first one leading", () => {
    const html = stage(
      deskView([
        brief("invite", {
          title: "Maya invite",
          subtitle: "wants 30 minutes this week",
          facts: [
            { label: "Effective", value: "December 1, 2026" },
            { label: "Affected", value: "Observability logs and traces" }
          ],
          options: [{ label: "Tue 10:00" }, { label: "Wed 2:30 PM", detail: "Wednesday afternoon" }]
        })
      ])
    );

    expect(html).toContain("Maya invite");
    expect(html).toContain("wants 30 minutes this week");
    expect(html.match(/data-lead/g)).toHaveLength(1);
    // The facts are how ky knows, one tap away.
    expect(html).not.toContain("December 1, 2026");
    expect(html).toContain("Tue 10:00");
    expect(html).toContain("Wed 2:30 PM");
    // No carousel: no pill strip, no "1 of 1" counter, no modal sheet.
    expect(html).not.toContain("today-pill");
    expect(html).not.toContain("today-counter");
    expect(html).not.toContain("1 of 1");
    expect(html).not.toContain("<dialog");
    expect(html).not.toContain("brief-sheet");
  });

  it("gives a brief Done, and Open chat when it has one", () => {
    const plain = stage(deskView([brief("note", { kind: "alert", label: "Heads-up", title: "Renewal" })]));
    expect(plain).toContain(">Done</button>");
    expect(plain).toContain("Open chat");

    const hidden = stage(deskView([brief("dream", { kind: "alert", label: "Heads-up", title: "Dream note", session: null })]));
    expect(hidden).toContain(">Done</button>");
    expect(hidden).not.toContain("Open chat");
  });

  it("offers Done and Open chat beside a brief's options too", () => {
    const html = stage(deskView([brief("invite", { options: [{ label: "Tue 10:00" }] })]));

    expect(html).toContain(">Tue 10:00</button>");
    expect(html).toContain(">Done</button>");
    expect(html).toContain("Open chat");
  });

  it("takes the user's own words for a decision, not for news", () => {
    expect(stage(deskView([brief("a", { options: [{ label: "Tue 10:00" }] })]))).toContain(">Something else…</button>");
    expect(stage(deskView([brief("a")]))).toContain(">Answer…</button>");
    expect(stage(deskView([brief("a", { kind: "alert" })]))).not.toMatch(/Something else|Answer…/);
  });

  it("takes a rating on the row without opening it, and shows the one it has", () => {
    const html = stage(deskView([brief("note", { verdict: "useful", body: "Why it matters." })]));

    expect(html).toContain('aria-expanded="false"');
    expect(html).toMatch(/aria-label="Useful"[^>]*aria-pressed="true"/);
    expect(html).toMatch(/aria-label="Unnecessary"[^>]*aria-pressed="false"/);
  });

  it("doesn't offer to open a brief that has nothing more to show", () => {
    expect(stage(deskView([brief("note", { kind: "alert" })]))).not.toContain("aria-expanded");
  });

  it("opens a row in place, and opens the one a push named", () => {
    const view = deskView([brief("summary", { kind: "summary", label: "Summary", title: "Today's documents", body: "The invoice is due Thursday.", items: [{ title: "Invoice 2291", detail: "$86.40" }] })]);

    expect(stage(view)).not.toContain("Invoice 2291");
    const opened = stage(view, { initialBrief: "summary" });
    expect(opened).toContain('aria-expanded="true"');
    expect(opened).toContain("The invoice is due Thursday.");
    expect(opened).toContain("Invoice 2291");
    expect(opened).toContain("$86.40");
    expect(opened).toContain("Useful");
    expect(opened).toContain("Unnecessary");
    expect(opened).not.toContain("<dialog");
  });

  it("offers a draft to read before it is sent", () => {
    expect(stage(deskView([brief("a", { kind: "draft", body: "Hi Maya", options: [{ label: "Send draft" }] })]))).toContain(">Read draft</button>");
  });

  it("puts what an opened brief says above its buttons", () => {
    const html = stage(
      deskView([brief("a", { body: "The invoice is due.", facts: [{ label: "Amount", value: "$86.40" }], items: [{ title: "Invoice 2291" }], options: [{ label: "Pay it" }] })]),
      { initialBrief: "a" }
    );

    const buttons = html.indexOf(">Pay it</button>");

    for (const said of ["The invoice is due.", "$86.40", "Invoice 2291"]) expect(html.slice(0, buttons)).toContain(said);
  });

  it("leaves one line with Undo where a thumb cleared a brief, which joins the handled ones only after it", () => {
    const view = deskView([brief("a", { status: "done", verdict: "noise", subtitle: "Read before", facts: [{ label: "Amount", value: "$86.40" }] })]);
    const html = stage(view, { receipts: new Map([["a", []]]) });

    expect(html).toMatch(/role="status">Cleared · not useful</);
    expect(html).toContain("Brief a");
    expect(html).toContain(">Undo</button>");

    for (const gone of ["Read before", "$86.40", ">Done</button>", "Open chat"]) expect(html).not.toContain(gone);

    expect(handled(view, "", ["a"])).toBe("");
    expect(handled(view)).toContain("Handled today (1)");
    expect(stage(view)).not.toContain("Cleared");
  });

  it("says ky won't raise it again once the user asked for that", () => {
    const never = deskView([brief("a", { status: "done", verdict: "noise", reason: "Don't bring this up again" })]);

    expect(stage(never, { receipts: new Map([["a", []]]) })).toMatch(/role="status">ky won(&#x27;|')t raise this again</);
  });

  it("keeps a receipt in its row's place, though ky lists the handled briefs last", () => {
    const view = deskView([brief("a"), brief("d"), brief("c", { status: "done", verdict: "useful" }), brief("b", { status: "done", verdict: "useful" })]);
    const html = stage(view, { receipts: new Map([["c", ["a", "b"]], ["b", ["a"]]]) });

    expect(html.match(/Brief [a-d](?=<)/g)).toEqual(["Brief a", "Brief b", "Brief c", "Brief d"]);
  });

  it("draws nothing with no open brief", () => {
    expect(stage(deskView([]))).toBe("");
  });
});

describe("handled briefs", () => {
  it("folds them under Handled today instead of drawing them as active rows", () => {
    const view = deskView([brief("h", { status: "done", answer: "Done", label: "Heads-up", title: "Renewal checked" })]);
    const html = handled(view);

    expect(html).toContain("<details");
    expect(html).toContain("Handled today (1)");
    expect(html).toContain("Renewal checked");
    // Collapsed by default, with no repeated "Done" answer, and no active actions.
    expect(html).not.toContain("<details class=\"brief-handled\" open");
    expect(html).not.toContain(">Done</button>");
    expect(html).not.toContain("Open chat");
  });

  it("shows an answer only when it says something, and opens a named one in place", () => {
    const view = deskView([brief("h", { status: "done", answer: "Wed 2:30 PM", label: "Invite", title: "Maya invite" })]);

    expect(handled(view)).toContain("Wed 2:30 PM");

    const opened = handled(view, "h");
    expect(opened).toContain("<details class=\"brief-handled\" open");
    expect(opened).toContain('aria-expanded="true"');
    expect(opened).toContain("Useful");
    expect(opened).not.toContain("<dialog");
  });

  it("shows why a rated one wasn't useful", () => {
    expect(handled(deskView([brief("h", { status: "done", verdict: "noise", reason: "Already signed" })]))).toContain("Not useful: Already signed");
  });

  it("offers Undo for a plain Done, not for an answer that was sent", () => {
    const row = (answer: string | null) => handled(deskView([brief("h", { status: "done", answer })]), "h");

    expect(row(null)).toContain(">Undo</button>");
    expect(row("Wed 2:30 PM")).not.toContain(">Undo</button>");
  });

  it("draws nothing when every brief is still open", () => {
    expect(handled(deskView([brief("open")]))).toBe("");
  });
});
