import Type, { type Static } from "typebox";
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

function commonToolHandler(mode: "morning" | "place" | "dedup" | "dream") {
  return (name: string, args: ToolArgs, state: ScenarioState): string => {
    if (name === "executor_skills") {
      return mode === "place"
        ? "Connected Executor apps: google_calendar (events, invites, free_slots), gmail (list_unread, search), weather (forecast), transit (route_time), github (open_prs)."
        : "Connected Executor apps: google_calendar (events, invites, free_slots), gmail (list_unread, search), github (open_prs).";
    }

    if (name === "executor_execute") {
      const code = args.code ?? args.program ?? args.script ?? JSON.stringify(args);

      return runExecutorMock(code, mode === "dream" ? "morning" : mode);
    }

    if (name === "browse") {
      return mode === "place"
        ? JSON.stringify({ weather: MOCK_PLACE_DATA.weather, transit: MOCK_PLACE_DATA.transit })
        : "Page loaded: no extra info.";
    }

    if (name === "memory_recall") {
      return mode === "place"
        ? "#12 2026-11-20 Alex is vegetarian and just joined Linear.\n#15 2026-11-25 User hates getting caught in rain without a jacket."
        : "#10 2026-11-18 Dentist appointments are fixed and hard to reschedule.";
    }

    if (name === "chat_search") {
      return mode === "place" ? "Nov 24: Alex said he just joined Linear and is vegetarian." : "(no matches)";
    }

    if (name === "anticipate") {
      if (args.action === "add") {
        state.addedAnticipations.push(args);

        return `Added anticipation #${state.addedAnticipations.length}.`;
      }

      return "Open anticipations: (listed in digest)";
    }

    if (name === "work_map") {
      state.mapOps.push(args);

      return `work_map ${args.action ?? "ok"} applied.`;
    }

    if (name === "desk_brief") {
      state.deskBriefs.push(args);

      return `Posted brief "${args.title ?? ""}" to Desk.`;
    }

    if (name === "memory_note" || name === "memory_forget" || name === "skill_view" || name === "skill_manage") {
      return `${name} ok.`;
    }

    return "ok";
  };
}

export const SCENARIOS: readonly Scenario[] = [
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

Already on Desk right now (do not create duplicate briefs for these):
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

The user marked these past Desk briefs as unnecessary (skip similar ones unless something materially changed):
- Promo / Flash sale emails (user: Never surface marketing or promo emails)
- Electricity invoice under $200 (user: Only alert me if an invoice is over $200)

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
