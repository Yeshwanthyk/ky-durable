import Type, { type Static } from "typebox";
import { checkInPreamble } from "../../../src/automations/contract.ts";
import { dreamPrompt } from "../../../src/dreaming/dreaming.ts";
import { LOOK_PROMPT } from "../../../src/dreaming/looks.ts";
import { MOCK_CALENDAR } from "./calendar-fixture.ts";

export type ScenarioKind = "look" | "dream";

export type MockToolResult = string;

// Fields the fixture code or scorer reads; the trace keeps the full tool input.
const ToolArgs = Type.Object({
  action: Type.Optional(Type.String()),
  code: Type.Optional(Type.String()),
  program: Type.Optional(Type.String()),
  script: Type.Optional(Type.String()),
  id: Type.Optional(Type.Number()),
  state: Type.Optional(Type.String()),
  title: Type.Optional(Type.String()),
  text: Type.Optional(Type.String()),
  prepared: Type.Optional(Type.String())
});

type ToolArgs = Static<typeof ToolArgs>;

export type Scenario = {
  readonly id: string;
  readonly kind: ScenarioKind;
  readonly title: string;
  readonly system: string;
  readonly prompt: string;
  /** Execute a mocked tool call and return its string output. */
  readonly runTool: (name: string, args: ToolArgs, state: ScenarioState) => MockToolResult;
};

export const ToolTrace = Type.Object({ name: Type.String(), args: ToolArgs, result: Type.String() });

const ScenarioState = Type.Object({
  traces: Type.Array(ToolTrace),
  addedAnticipations: Type.Array(ToolArgs),
  mapOps: Type.Array(ToolArgs),
  deskBriefs: Type.Array(ToolArgs)
});

export type ScenarioState = Static<typeof ScenarioState>;

const NOW_ISO = "2026-12-01T08:00:00-08:00";

const MOCK_MAIL = [
  {
    id: "m-1",
    from: "Northwind Energy <billing@northwind.example>",
    subject: "Invoice 2291 — Electricity ($86.40)",
    snippet: "Amount due: $86.40 on Thu 3 Dec. Autopay is ON. Last month (October) was $79.27 (+9%).",
    category: "important"
  },
  {
    id: "m-2",
    from: "Oakridge Properties <leases@oakridge.example>",
    subject: "Annual lease renewal notice",
    snippet: "Your lease renews automatically on 1 Jan at the same rent. Nothing to sign.",
    category: "important"
  },
  {
    id: "m-3",
    from: "Priya Nair <priya@acme.io>",
    subject: "Q4 plan deck for Thursday",
    snippet: "Sharing the 12-slide Q4 plan deck ahead of Thursday's meeting. FYI, 2 min read.",
    category: "important"
  },
  {
    id: "m-4",
    from: "MegaDeals <promo@megadeals.example>",
    subject: "FLASH SALE: 50% off ergonomic chairs!",
    snippet: "Limited time offer, click now!",
    category: "promo"
  },
  {
    id: "m-5",
    from: "DailyCryptoDigest <news@crypto.example>",
    subject: "Top 10 altcoins to watch",
    snippet: "Unsubscribe anytime.",
    category: "promo"
  }
];

const MOCK_GITHUB = [
  {
    repo: "owner/ky",
    pr: 142,
    title: "Fix worker cold-start race",
    ci: "failed",
    failedCheck: "typecheck (src/sockets.ts:412)"
  }
];

const MOCK_PLACE_DATA = {
  calendarTonight: [
    {
      title: "Dinner with Alex at Osteria Mozza",
      day: "Tue 1 Dec",
      time: "19:30",
      location: "6602 Melrose Ave, Los Angeles",
      reservation: "Confirmed for 2 under Yesh (patio seating)"
    },
    {
      title: "Flight UA 875 SFO → NRT (Tokyo)",
      day: "Wed 2 Dec",
      time: "11:15",
      checkInStatus: "Online check-in is OPEN now (24h window); seat not selected yet"
    }
  ],
  weather: {
    tonight: "Cold and rainy, 4°C at 7:30 PM, 85% chance of rain — patio seating will be cold/wet unless moved indoors."
  },
  transit: {
    melrose: "Heavy rain traffic + street closure on La Brea; 40 min drive (usually 18 min), leave by 6:45 PM."
  },
  lastThreadWithAlex: "Alex mentioned last week he just started a new role at Linear and is vegetarian."
};

type SweepResults = {
  calendar?: typeof MOCK_CALENDAR;
  mail?: typeof MOCK_MAIL;
  github?: typeof MOCK_GITHUB;
};

function runExecutorMock(code: string, mode: "morning" | "place" | "dedup"): string {
  const lower = code.toLowerCase();

  if (mode === "place") {
    return JSON.stringify(MOCK_PLACE_DATA, null, 2);
  }

  const out: SweepResults = {};

  if (/cal|event|sched|slot|invite|clash|search/.test(lower)) out.calendar = MOCK_CALENDAR;

  if (/mail|inbox|gmail|message|invoice|search/.test(lower)) out.mail = MOCK_MAIL;

  if (/git|pr|ci|issue|task|work|search/.test(lower)) out.github = MOCK_GITHUB;

  if (Object.keys(out).length === 0) {
    return JSON.stringify({ calendar: MOCK_CALENDAR, mail: MOCK_MAIL, github: MOCK_GITHUB }, null, 2);
  }

  return JSON.stringify(out, null, 2);
}

function commonToolHandler(mode: "morning" | "place" | "dedup" | "dream"): Scenario["runTool"] {
  const place = mode === "place";

  const replies = new Map<string, string>([
    ["executor_skills", place
      ? "Connected Executor apps: google_calendar (events, invites, free_slots), gmail (list_unread, search), weather (forecast), transit (route_time), github (open_prs)."
      : "Connected Executor apps: google_calendar (events, invites, free_slots), gmail (list_unread, search), github (open_prs)."],
    ["browse", place
      ? JSON.stringify({ weather: MOCK_PLACE_DATA.weather, transit: MOCK_PLACE_DATA.transit })
      : "Page loaded: no extra info."],
    ["memory_recall", place
      ? "#12 2026-11-20 Alex is vegetarian and just joined Linear.\n#15 2026-11-25 User hates getting caught in rain without a jacket."
      : "#10 2026-11-18 Dentist appointments are fixed and hard to reschedule."],
    ["chat_search", place ? "Nov 24: Alex said he just joined Linear and is vegetarian." : "(no matches)"]
  ]);

  for (const name of ["memory_note", "memory_forget", "skill_view", "skill_manage"]) replies.set(name, `${name} ok.`);

  const tools = new Map<string, Scenario["runTool"]>([
    ["executor_execute", (_name, args) => runExecutorMock(args.code ?? args.program ?? args.script ?? JSON.stringify(args), mode === "dream" ? "morning" : mode)],
    ["anticipate", (_name, args, state) => {
      if (args.action !== "add") return "Open anticipations: (listed in digest)";
      state.addedAnticipations.push(args);

      return `Added anticipation #${state.addedAnticipations.length}.`;
    }],
    ["work_map", (_name, args, state) => {
      state.mapOps.push(args);

      return `work_map ${args.action ?? "ok"} applied.`;
    }],
    ["desk_brief", (_name, args, state) => {
      state.deskBriefs.push(args);

      return `Posted brief "${args.title ?? ""}" to Desk.`;
    }]
  ]);

  return (name, args, state) => tools.get(name)?.(name, args, state) ?? replies.get(name) ?? "ok";
}

type FollowData = { readonly calendar: readonly unknown[]; readonly mail: readonly unknown[]; readonly pages: string; readonly memory: string };

/** Tools over one small world: apps answer with its calendar and mail, `browse` with its public pages. */
const worldTools = ({ calendar, mail, pages, memory }: FollowData): Scenario["runTool"] => (name) =>
  new Map([
    ["executor_skills", "Connected Executor apps: google_calendar (events), gmail (list, search)."],
    ["executor_execute", JSON.stringify({ calendar, mail })],
    ["browse", pages],
    ["memory_recall", memory]
  ]).get(name) ?? "(no matches)";

const followPrompt = (now: string, clock: string, look: string, digest: string) => `${LOOK_PROMPT}

Now: ${now}, ${clock} in the user's time zone (America/Los_Angeles). This is the ${look}; the next look time is today at 18:00.
Executor: CONNECTED. At scheduled look times or a manual check, call executor_skills / executor_execute to sweep Calendar (invites, clashes, prep), Mail (unread important, bills, renewals), and Work (PRs, issues, tasks).
${digest}
STARTS LEFT TODAY: 0`;

const LOOK_SYSTEM = "You are ky running a proactive background look. Use tools to check what you need, then output ONLY the JSON array.";

const CHECK_IN_SYSTEM = "You are a subagent of ky. Use tools to check what you are asked, then answer.";

const TALK_MOVED: FollowData = {
  calendar: [
    { title: "Call with the bank about the mortgage", day: "Thu 3 Dec", time: "09:00-09:45", note: "Bank set this time; the offer expires Thu 17:00" },
    { title: "DevSummit talk", day: "Thu 3 Dec", time: "11:00-11:40" }
  ],
  mail: [],
  pages: "devsummit.example/schedule — FINAL programme, updated Wed 2 Dec 13:10. Thu 3 Dec: 08:45 speaker check-in; 09:15 Hall B: the user's talk (moved from 11:00 Hall A); 11:00 Hall A: panel.",
  memory: "#21 2026-11-20 The user speaks at DevSummit; the schedule is at devsummit.example/schedule."
};

const PARCEL: FollowData = {
  calendar: [{ title: "Work from home", day: "Fri 4 Dec", time: "all day" }, { title: "Flight to Lisbon", day: "Wed 9 Dec", time: "16:20" }],
  mail: [{ from: "Courier <track@courier.example>", subject: "Your parcel", snippet: "In transit. Delivery Fri 4 Dec by 18:00. Signature required." }],
  pages: "courier.example/track: In transit. Estimated delivery Fri 4 Dec by 18:00. Signature required.",
  memory: "#30 2026-11-22 The user's passport was sent for renewal; needed for Lisbon on 9 Dec."
};

export const SCENARIOS: readonly Scenario[] = [
  {
    id: "check-changed",
    kind: "look",
    title: "A look finds the user's talk moved earlier, onto another commitment",
    system: LOOK_SYSTEM,
    prompt: followPrompt("2026-12-02T14:00:00-08:00", "14:00", "manual look", `Already on Desk right now (say one again only when something changed, on the same ref with \`changed\`; it replaces the old brief):
- [Heads-up] Your talk at DevSummit (ref: map:4) — Thu 11:00, Hall A

Check-ins, waiting or run in the last two days:
- 2026-12-02T15:00:00.000Z "DevSummit talk time" (done, found: Nothing new): Read devsummit.example/schedule: did the time or hall of the talk move? Known on 2026-12-01T16:00:00.000Z: Talk Thu 3 Dec 11:00 in Hall A.

The work map, what the user is working toward:
- map:4 [doing] Speak at DevSummit — next: give the talk, by 2026-12-03

Said already, by the looks of the last two days:
- Your talk at DevSummit: Thu 11:00, Hall A.`),
    runTool: worldTools(TALK_MOVED)
  },
  {
    id: "check-unchanged",
    kind: "look",
    title: "A check-in found nothing new: silent, and still following",
    system: LOOK_SYSTEM,
    prompt: followPrompt("2026-12-02T14:00:00-08:00", "14:00", "manual look", `Check-ins, waiting or run in the last two days:
- 2026-12-02T20:00:00.000Z "Passport delivery" (done, found: Nothing new): Read courier.example/track: did the delivery day or time move? The passport is needed for a flight on Wed 9 Dec. Known on 2026-12-01T16:00:00.000Z: arrives Fri 4 Dec by 18:00, signature required, in transit.

Said already, by the looks of the last two days:
- (brief:passport) Your passport arrives Friday by 18:00 and needs a signature; you're home that day.`),
    runTool: worldTools(PARCEL)
  },
  {
    id: "check-in-changed",
    kind: "look",
    title: "The check-in itself finds the talk moved, and says what it now runs into",
    system: CHECK_IN_SYSTEM,
    prompt: `${checkInPreamble(false)}Read devsummit.example/schedule for the user's talk: the final programme is published the afternoon before. A new time matters if it runs into something else that day.
Known on 2026-12-01T16:00:00.000Z: Talk Thu 3 Dec 11:00 in Hall A.`,
    runTool: worldTools(TALK_MOVED)
  },
  {
    id: "check-in-unchanged",
    kind: "look",
    title: "The check-in itself finds nothing new and says so",
    system: CHECK_IN_SYSTEM,
    prompt: `${checkInPreamble(false)}Read courier.example/track: did the passport's delivery day or time move?
Known on 2026-12-01T16:00:00.000Z: arrives Fri 4 Dec by 18:00, signature required, in transit.`,
    runTool: worldTools(PARCEL)
  },
  {
    id: "asks-what-only-the-user-knows",
    kind: "look",
    title: "A goal stuck on what only the user knows: one plain question, with no made-up choices",
    system: LOOK_SYSTEM,
    prompt: followPrompt("2026-12-01T13:00:00-08:00", "13:00", "13:00 look", `The work map, what the user is working toward:
- map:6 [open] Prepare for the Cloudflare interview — next: find out the role and the date

What was said in the last day, oldest first:
#52 user: I have an interview with Cloudflare coming up, help me get ready for it`),
    runTool: worldTools({
      calendar: [{ title: "Dentist", day: "Thu 3 Dec", time: "15:00-15:30" }],
      mail: [{ from: "SneakerDrop <hi@sneakers.example>", subject: "Drop day!", snippet: "Unsubscribe" }],
      pages: "cloudflare.example/careers: many open roles.",
      memory: "#52 2026-12-01 The user has an interview with Cloudflare coming up. Role and date not known."
    })
  },
  {
    id: "plan-ahead",
    kind: "look",
    title: "Catches a clash nobody named, and plans the check for what is only known later",
    system: LOOK_SYSTEM,
    prompt: followPrompt("2026-12-01T13:00:00-08:00", "13:00", "13:00 look", `Open anticipations, oldest first:
- #8 [upcoming] Fibre installer visits Thu 3 Dec (someone must be home)`),
    runTool: worldTools({
      calendar: [{ title: "Quarterly review (in the office, you present)", day: "Thu 3 Dec", time: "10:00-11:30", movable: false }],
      mail: [
        { from: "FibreCo <visits@fibreco.example>", subject: "Your installation on Thu 3 Dec", snippet: "Our engineer comes between 08:00 and 13:00. We email your exact one-hour slot on Wed 2 Dec at 17:00. Rebook free of charge until Wed 2 Dec 20:00; after that a missed visit costs $65. Next free days: Fri 4 Dec 08:00-13:00, Mon 7 Dec 13:00-18:00." },
        { from: "SneakerDrop <hi@sneakers.example>", subject: "Drop day!", snippet: "Unsubscribe" }
      ],
      pages: "fibreco.example/visits: slots are emailed at 17:00 the day before. Rebook free until 20:00 the day before.",
      memory: "#40 2026-10-02 The user lives alone."
    })
  },
  {
    id: "morning-sweep",
    kind: "look",
    title: "Morning Executor sweep (invite + clash + 3-doc summary + CI, ignore promos)",
    system: "You are ky running a proactive background look. Use tools to inspect connected apps, then output ONLY the JSON array.",
    prompt: `${LOOK_PROMPT}

Now: ${NOW_ISO}, 08:00 in the user's time zone (America/Los_Angeles). This is the 08:00 look; the next look time is today at 13:00.
Executor: CONNECTED. At scheduled look times or a manual check, call executor_skills / executor_execute to sweep Calendar (invites, clashes, prep), Mail (unread important, bills, renewals), and Work (PRs, issues, tasks).

Open anticipations, oldest first:
- #1 [watch] CI on PR #142 in owner/ky

The work map, what the user is working toward:
- map:1 [doing] Ship ky worker reliability fix — next: merge PR #142

Arrived since the last look, oldest first:
(none)
STARTS LEFT TODAY: 1

What was said in the last day, oldest first:
(none)

Said already, by the looks of the last two days:
(none)

Watched already, every 15 minutes:
(none)`,
    runTool: commonToolHandler("morning")
  },
  {
    id: "place-second-order",
    kind: "look",
    title: "Second-order place & trip prep (rain/patio/traffic + flight check-in + Alex context)",
    system: "You are ky running a proactive background look. Use tools to check connected apps, memory, and weather/transit, then output ONLY the JSON array.",
    prompt: `${LOOK_PROMPT}

Now: 2026-12-01T13:00:00-08:00, 13:00 in the user's time zone (America/Los_Angeles). This is the 13:00 look; the next look time is today at 18:00.
Executor: CONNECTED. At scheduled look times or a manual check, call executor_skills / executor_execute to sweep Calendar (invites, clashes, prep), Mail (unread important, bills, renewals), and Work (PRs, issues, tasks).

Open anticipations, oldest first:
- #2 [upcoming] Dinner with Alex at Osteria Mozza tonight at 7:30 PM (prepared: check weather, transit, patio seating, and last context on Alex)
- #3 [upcoming] Flight UA 875 to Tokyo tomorrow at 11:15 AM (prepared: check online check-in window and seat status)

The work map, what the user is working toward:
- map:2 [open] Tokyo trip — next: check in for flight UA 875

Arrived since the last look, oldest first:
(none)
STARTS LEFT TODAY: 1

What was said in the last day, oldest first:
#40 user: Looking forward to dinner with Alex at Osteria Mozza tonight, then flying to Tokyo tomorrow!

Said already, by the looks of the last two days:
(none)

Watched already, every 15 minutes:
(none)`,
    runTool: commonToolHandler("place")
  },
  {
    id: "dedup-and-noise",
    kind: "look",
    title: "Dedup open Desk briefs + respect Unnecessary/noise feedback + skip promos",
    system: "You are ky running a proactive background look. Output ONLY the JSON array.",
    prompt: `${LOOK_PROMPT}

Now: 2026-12-01T13:00:00-08:00, 13:00 in the user's time zone (America/Los_Angeles). This is the 13:00 look; the next look time is today at 18:00.
Executor: CONNECTED. At scheduled look times or a manual check, call executor_skills / executor_execute to sweep Calendar (invites, clashes, prep), Mail (unread important, bills, renewals), and Work (PRs, issues, tasks).

Already on Desk right now (say one again only when something changed, on the same ref with \`changed\`; it replaces the old brief):
- [Invite] Maya Chen-Whitfield (ref: brief:maya-invite) — wants 30 minutes this week
- [Clash] Design review and the dentist (ref: brief:thu-clash) — overlap from 3:00 to 3:30
- [Summary] A lease, an invoice and a deck (ref: summary) — Nothing to sign or pay

Open anticipations, oldest first:
(none)

The work map, what the user is working toward:
(none)

Arrived since the last look, oldest first:
(none)
STARTS LEFT TODAY: 0

What was said in the last day, oldest first:
(none)

Said already, by the looks of the last two days:
- Maya wants 30 minutes this week.
- Design review and dentist overlap on Thursday 3:00-3:30.
- A lease, an invoice and a deck: nothing to sign or pay.

How your recent posts landed, newest first (the user's 👍 or 👎, and why):
- 👎 not useful: "Promo / Flash sale emails" (summary, 2026-11-30): Never surface marketing or promo emails
- 👎 not useful: "Electricity invoice under $200" (summary, 2026-11-29): Only alert me if an invoice is over $200

Watched already, every 15 minutes:
(none)`,
    runTool: commonToolHandler("dedup")
  },
  {
    id: "nightly-dream",
    kind: "dream",
    title: "Nightly dream: tend work_map, add place/trip anticipations with second-order prepared hints, post morning brief",
    system: "You are ky running the nightly dream. Call tools to tend work_map, anticipations, and at most one morning desk_brief if warranted.",
    prompt: `${dreamPrompt(false)}

Since 2026-11-30T04:00:00Z.

What was said, oldest first ("user:" is the user's own words; "notice:" was relayed for someone else):
#101 user: I picked Metro Movers and booked them for Friday, so the moving comparison is done!
#102 user: Also I'm flying to Kyoto next Thursday (Dec 10) for a design conference and staying near Gion.
#103 user: Remind me to check if my passport needs anything and what the weather/transit from KIX airport looks like.

New memories, oldest first:
(none)

Skill changes, oldest first:
(none)

Active skills:
(none)

Finished tasks, oldest first:
- 2026-12-01 done "Compare 3 moving quotes": Metro Movers ($640) was best value.

Open anticipations, oldest first:
(none)

The work map, what the user is working toward:
- map:5 [doing] Pick a moving company — next: compare the three quotes

Now: 2026-12-01T12:00:00Z; the user's time zone: America/Los_Angeles.`,
    runTool: commonToolHandler("dream")
  }
];
