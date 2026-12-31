import Type, { type Static } from "typebox";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { decodeOr } from "../core/decode.ts";
import type { Pace } from "./pace";

/**
 * The dreaming domain's contract: the shapes, tool names, frozen table names and row decoders of
 * memory (OptMem), SOUL.md and its versioned files, the nightly dream's mark, and anticipations. A leaf: it imports
 * nothing else from the folder, so the files here use it without a cycle. Outside src/dreaming/,
 * import this for types and names, and ./wiring for the classes that run.
 */

/** A row as `sql.exec` returns it, or none: what the decoders below check. */
type Row = Readonly<Record<string, SqlStorageValue>> | undefined;

// Tables. A backup restores each by name (staged as ky_restore__<table>), so these never change.
export const DREAMING_TABLES = {
  /** OptMem's append-only log of one-line memories. */
  memoryLog: "memo_log",
  /** OptMem's summaries, one per aligned power-of-two block of the log. */
  memoryTree: "memo_tree",
  /** Where the last finished dream read up to: one row. */
  dreamMark: "ky_dream",
  /** When the user was last here, so the dream waits until they are away: one row. */
  presence: "ky_presence",
  /** Every version of SOUL.md and of each specialist's brief, told apart by `key`. */
  soulVersions: "ky_soul_versions",
  /** One row per change a dream made, with what it replaced, so the user can undo it. */
  dreamLedger: "ky_dream_ledger",
  /** What ky expects to matter soon: open loops, dates ahead, likely asks, watches; each cites its evidence. */
  anticipations: "ky_anticipations",
  /** Each thing ky put in front of the user unasked (a report in a chat, a recall block), and what became of it. */
  surfaced: "ky_surfaced",
  /** How proactive ky is: on or off. One row. */
  proactivity: "ky_proactivity",
  /** The memories each dream run noted, against its cap: one row per dream conversation. */
  dreamNotes: "ky_dream_notes",
  /** The user's 👍 or 👎 on each of ky's unasked posts, by the post's delivery id. */
  postVerdicts: "ky_post_verdicts",
  /** What woke ky between looks (a mail), each taken by one look. */
  lookEvents: "ky_look_events",
  /** Each look that asked the model: its trigger and what it read. */
  lookRuns: "ky_look_runs",
  /** The look ky booked for itself next, and why. One row, or none. */
  lookNext: "ky_look_next",
  /** The user's work map: what they are working toward and its next step. */
  workMap: "ky_map",
  /** Work ky started on its own, and what the user made of it. */
  starts: "ky_starts",
  /** The id each start's chat is opening under, kept until the start is recorded. */
  startOpenings: "ky_start_openings",
  /** Structured briefs posted to the Desk (summaries, decisions, drafts, alerts). */
  briefs: "ky_briefs"
} as const;

// Tool names.

export const DESK_BRIEF = "desk_brief";

export const MEMORY_NOTE = "memory_note";

export const MEMORY_RECALL = "memory_recall";

export const MEMORY_ZOOM = "memory_zoom";

export const MEMORY_FORGET = "memory_forget";

export const CHAT_SEARCH = "chat_search";

export const SOUL_EDIT = "soul_edit";

export const ANTICIPATE = "anticipate";

/** The memory tools that change it; what a specialist may never call. */
export const MEMORY_WRITE_TOOLS = [MEMORY_NOTE, MEMORY_FORGET, ANTICIPATE] as const;

/** The memory extension's tools a dream may call, in the order its prompt lists them. */
export const DREAM_MEMORY_TOOLS = [MEMORY_RECALL, MEMORY_ZOOM, MEMORY_NOTE, MEMORY_FORGET, CHAT_SEARCH, ANTICIPATE] as const;

// Memory.

export const MemoryRow = Schema.Struct({ id: Schema.Int, date: Schema.String, text: Schema.String });

export type MemoryRow = typeof MemoryRow.Type;

const MemoryItem = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("memory"), ...MemoryRow.fields }),
  Schema.Struct({ kind: Schema.Literal("block"), block: Schema.String, text: Schema.NullOr(Schema.String), from: Schema.String, to: Schema.String })
]);

export type MemoryItem = typeof MemoryItem.Type;

const MemoryView = Schema.Struct({ count: Schema.Int, newest: Schema.NullOr(Schema.String), items: Schema.Array(MemoryItem) });

export type MemoryView = typeof MemoryView.Type;

const MemorySearch = Schema.Struct({ matches: Schema.Array(MemoryRow), total: Schema.Int, regex: Schema.Boolean });

export type MemorySearch = typeof MemorySearch.Type;

const CountRow = Type.Object({ n: Type.Integer() });

/** A COUNT(*) row; 0 when it isn't one. */
export const countOf = (row: Row): number => decodeOr(CountRow, row, { n: 0 }).n;

// Anticipations.

/** Who made a row: the nightly dream, an episode review, or the user (through the chat). Only machine-made rows are the dream's to change. */
const Creator = Schema.Literals(["dream", "episode", "user"]);

export type Creator = typeof Creator.Type;

/** A commitment or thread; a date; a question likely next; a condition worth a gate. */
const AnticipationKind = Schema.Literals(["open_loop", "upcoming", "predicted_ask", "watch"]);

export type AnticipationKind = typeof AnticipationKind.Type;

export const ANTICIPATION_KINDS = AnticipationKind.literals;

const AnticipationStatus = Schema.Literals(["open", "surfaced", "done", "dismissed", "expired"]);

export type AnticipationStatus = typeof AnticipationStatus.Type;

/** What a row rests on: `ky_history` rowids (chat messages) and `memo_log` ids. */
const Evidence = Schema.Struct({ messages: Schema.Array(Schema.Int), memories: Schema.Array(Schema.Int) });

export type Evidence = typeof Evidence.Type;

/** A row of ky_anticipations as stored: evidence as JSON text, pinned as 0 or 1, times in epoch ms. */
const AnticipationRow = Schema.Struct({
  id: Schema.Int,
  created_at: Schema.Number,
  created_by: Creator,
  kind: AnticipationKind,
  text: Schema.String,
  evidence: Schema.fromJsonString(Evidence),
  prepared: Schema.NullOr(Schema.String),
  window_from: Schema.NullOr(Schema.Number),
  window_to: Schema.NullOr(Schema.Number),
  status: AnticipationStatus,
  pinned: Schema.Int,
  absorbed_into: Schema.NullOr(Schema.Int),
  closed_at: Schema.NullOr(Schema.Number),
  recalled_at: Schema.optionalKey(Schema.NullOr(Schema.Number))
});

export type Anticipation = Omit<typeof AnticipationRow.Type, "pinned"> & { readonly pinned: boolean };

const decodeAnticipation = Schema.decodeUnknownOption(AnticipationRow);

/** A stored row, or undefined when a restore left it damaged (evidence included): callers skip it. */
export const anticipationRow = (row: Row): Anticipation | undefined => Option.getOrUndefined(Option.map(decodeAnticipation(row), (stored) => ({ ...stored, pinned: stored.pinned !== 0 })));

// Proactivity and what ky surfaced.

/** How proactive ky is: on, or off for nothing unasked. */
export const ProactivityLevelSchema = Type.Union([Type.Literal("off"), Type.Literal("on")]);

export type ProactivityLevel = Static<typeof ProactivityLevelSchema>;

/**
 * What became of a surfaced thing: it expired, or, for a recall block, it was missed: the model still searched memory
 * or the chats itself in the same turn. An older ky's brief and suggestions also stored acted and dismissed, never
 * read now.
 */
export const SurfacedOutcome = Schema.Literals(["expired", "missed"]);

export type SurfacedOutcome = typeof SurfacedOutcome.Type;

/** A shown thing's key and text, as a chat's recall blocks are read back. */
export const ShownItem = Schema.Struct({ item: Schema.String, text: Schema.String });

export type ShownItem = typeof ShownItem.Type;

/** The user's say on one of ky's unasked posts: it helped (👍) or it didn't (👎). */
export const PostVerdict = Schema.Literals(["useful", "not-useful"]);

export type PostVerdict = typeof PostVerdict.Type;

export const VERDICT_REASON_CHARS = 200;

/** The reason that is more than a 👎: ky never raises the thing again, until the user takes it back or asks for it. */
export const NEVER_AGAIN = "Don't bring this up again";

/** A verdict as the page sends it: the post's delivery id, and a 👎's short reason, if the user gave one. */
const VerdictInput = Schema.Struct({
  item: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(500)),
  verdict: PostVerdict,
  reason: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(VERDICT_REASON_CHARS)))
});

export type VerdictInput = typeof VerdictInput.Type;

/** A verdict as the page sent it, decoded at the socket: none when it isn't one. */
export const decodeVerdict = Schema.decodeUnknownOption(VerdictInput);

/** A post's verdict as the page shows it. */
const VerdictView = Schema.Struct({ item: Schema.String, text: Schema.String, verdict: PostVerdict, reason: Schema.NullOr(Schema.String) });

export type VerdictView = typeof VerdictView.Type;

/** The verdicts of the last 30 days, newest first, and how many of them were 👍. */
export type PostVerdicts = { readonly verdicts: readonly VerdictView[]; readonly useful: number; readonly judged: number };

const Recalled = Schema.Struct({ entry: Schema.Int, lines: Schema.Array(Schema.String) });

export type Recalled = typeof Recalled.Type;

/** A look time: local HH:MM. */
export const LOOK_TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

/** Look times a user may set, at most. */
export const LOOK_TIMES = 4;

/** Posts a day that may push to the user's devices, at most, as Settings › Proactivity sets it. */
export const RIGHT_AWAY_MOST = 24;

/** Settings › Proactivity: the level, the look times, earliest first, and how many posts a day push right away. */
/** A Desk brief's kind: a decision with choices, a summary of items to read, a prepared draft, or an alert. */
export type BriefKind = "decision" | "summary" | "draft" | "alert";

export type BriefTone = "info" | "review" | "risk" | "done";

export type BriefVerdict = "useful" | "noise";

/** What the user does with a brief: tick it off, pick an option, or undo a plain Done. */
export type BriefAction = "done" | "pick" | "undo";

/** `read` and `kept`: of how many messages looked at, how many were for the user. A `risk` fact is a source ky couldn't read. */
export type BriefFact = { readonly label: string; readonly value: string; readonly tone?: "risk"; readonly read?: number; readonly kept?: number };

export type BriefOption = { readonly label: string; readonly detail?: string; readonly reply?: string };

/**
 * With `at` (and `end`, both ISO) an item is a thing in the user's day. A `drive` runs from when they must leave until
 * they must be there, `usual` being its usual minutes; a `window` is a span they needn't be busy in, as a delivery's.
 */
export type BriefItem = {
  readonly title: string;
  readonly detail?: string;
  readonly meta?: string;
  readonly body?: string;
  readonly at?: string;
  readonly end?: string;
  readonly type?: "drive" | "window";
  readonly usual?: number;
};

export type Brief = {
  readonly id: string;
  readonly ref: string;
  readonly session: string | null;
  readonly kind: BriefKind;
  readonly tone: BriefTone;
  readonly label: string;
  readonly title: string;
  readonly subtitle: string;
  readonly body: string;
  readonly cta: string;
  readonly facts: readonly BriefFact[];
  readonly options: readonly BriefOption[];
  readonly items: readonly BriefItem[];
  readonly at: number;
  readonly status: "open" | "done";
  /** The option the user picked, sent to ky; null for a plain Done, which sent nothing and can be undone. */
  readonly answer: string | null;
};

/** A brief as the Desk shows it, with the user's rating of it and why (src/dreaming/verdicts.ts). */
export type BriefView = Brief & { readonly verdict: BriefVerdict | null; readonly reason: string | null };

export type BriefDraft = {
  readonly id: string;
  readonly ref: string;
  readonly session?: string | null;
  readonly kind: BriefKind;
  readonly tone?: BriefTone;
  readonly label?: string;
  readonly title: string;
  readonly subtitle?: string;
  readonly body?: string;
  readonly cta?: string;
  readonly facts?: readonly BriefFact[];
  readonly options?: readonly BriefOption[];
  readonly items?: readonly BriefItem[];
};

/** The ref a brief on a work map item carries: a decision is drawn on the item's row, and lasts while the item is open. */
export const mapRef = (item: number): string => `map:${item}`;

/** The ref of the standing brief on the user's day: the Desk's front page, written again by each look, and never handled. */
export const DAY_REF = "today";

/** The Desk: what ky is tracking, today's briefs, and what it is doing on its own (src/ui/Desk.tsx, src/ui/desk/DeskPage.tsx). */
export type DeskView = {
  readonly pace: Pace;
  readonly looks: readonly string[];
  readonly briefs: readonly BriefView[];
  readonly map: ReadonlyArray<{ readonly id: number; readonly title: string; readonly state: string; readonly next: string; readonly by: string; readonly updated_at: number }>;
  readonly starts: ReadonlyArray<{ readonly id: string; readonly ref: string; readonly session: string; readonly title: string; readonly at: number; readonly verdict: "kept" | "discarded" | null }>;
  /** The look ky booked for itself, and why; null when none is. */
  readonly next: { readonly at: number; readonly why: string } | null;
};

export type TrackAction = "clear" | "undo";

export type Desk = {
  readonly view: () => DeskView;
  readonly onChange?: (listener: () => void) => void;
  /** Keep or discard what ky started; discarding archives its chat. Once each. */
  readonly judge: (id: string, verdict: "kept" | "discarded") => DeskView | { readonly refused: string };
  /** Clear something ky keeps track of, or put it back. */
  readonly track: (item: number, action: TrackAction) => DeskView | { readonly refused: string };
  /** Handle a Desk brief: mark done or pick an option (which can reply into a chat), or undo a plain Done. */
  readonly act: (id: string, action: BriefAction, choice?: string, reply?: string) => Promise<DeskView | { readonly refused: string }>;
  /** Rate a Desk brief as useful or noise, with an optional note for future looks; null takes the rating back. */
  readonly rate: (id: string, verdict: BriefVerdict | null, note?: string) => DeskView | { readonly refused: string };
  /** Trigger an immediate look right now and return the refreshed Desk. */
  readonly lookNow: () => Promise<DeskView>;
};

export type ProactivityView = { readonly level: ProactivityLevel; readonly looks: readonly string[]; readonly rightAway: number; readonly pace: Pace };

export { EVENT_TIME, NEXT_TIME } from "./pace.ts";

export type { Pace };

// SOUL.md.

export const SoulChangeSchema = Type.Object({
  action: Type.Union([Type.Literal("edit"), Type.Literal("patch"), Type.Literal("revert")]),
  body: Type.Optional(Type.String()),
  old: Type.Optional(Type.String()),
  new: Type.Optional(Type.String()),
  version: Type.Optional(Type.Number())
});

export type SoulChange = Static<typeof SoulChangeSchema>;

export type { SoulVersion, SoulView, VersionRefusal } from "./versioned";

// Dreaming.

/**
 * The point the last dream read up to: the memory count, the time, and pi's commit sequence of the last
 * chat message it read (absent or 0 before one was kept, when what was said is read by time).
 */
const Mark = Schema.Struct({
  memories: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  at: Schema.Number.check(Schema.isGreaterThanOrEqualTo(0)),
  said: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)))
});

export type Mark = typeof Mark.Type;

const decodeMark = Schema.decodeUnknownOption(Mark);

/** Before the first dream, or when the stored mark is damaged: the beginning, so the next dream reads everything. */
export const NO_MARK: Mark = { memories: 0, at: 0 };

/** The stored mark, or NO_MARK when there is none or it is damaged. */
export const markOf = (row: Row): Mark => Option.getOrElse(decodeMark(row), () => NO_MARK);

/** What the dream knows of check-ins: whether it may book them, the user's time zone, and the ones waiting. */
export type CheckInsNow = { readonly on: boolean; readonly zone: string | null; readonly waiting: readonly string[] };

// The dream's ledger.

/**
 * A change a background run made: to a skill (`before` its prior version's id, null for a create; `after` the
 * version it made) or a forget (`before` the summary's words).
 */
export const DreamLedgerRow = Type.Object({
  id: Type.Number(),
  /** The dream's run token, which its stale pass shares; a review's conversation; or, from before tokens, a dream's session or stale-<date>. */
  run: Type.String(),
  /** Who made it: "dream", "review" or a later background run; null for a dream's from before this was kept. */
  actor: Type.Union([Type.String(), Type.Null()]),
  kind: Type.Union([Type.Literal("skill"), Type.Literal("memory")]),
  action: Type.String(),
  /** The skill's name, or the forgotten summary's block. */
  target: Type.String(),
  before: Type.Union([Type.Number(), Type.String(), Type.Null()]),
  reason: Type.Union([Type.String(), Type.Null()]),
  absorbed_into: Type.Union([Type.String(), Type.Null()]),
  /** The skill version the change made; null for a forget, and for changes from before this was kept, whose undo looks at nothing since. */
  after: Type.Union([Type.Number(), Type.Null()]),
  at: Type.Number(),
  undone_at: Type.Union([Type.Number(), Type.Null()])
});

export type DreamLedgerRow = Static<typeof DreamLedgerRow>;

export type { DreamLedger } from "./ledger";

export type { Compressor, Memory } from "./memory";

export type { Presence } from "./presence";

export type { Proactivity } from "./proactivity";

export type { Recall } from "./recall";

export type { Soul } from "./soul";

// The user's local time, from their IANA time zone (the browser's, via Automations.setZone): what the dream's 04:00,
// the look times and a day's pushes are counted in. An unknown or unnamed zone counts as UTC.

/** One formatter per zone, as making one costs far more than using it; null for a zone Intl does not know. */
const formatters = new Map<string, Intl.DateTimeFormat | null>();

function formatter(zone: string): Intl.DateTimeFormat | null {
  if (!formatters.has(zone)) {
    try {
      formatters.set(zone, new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" }));
    } catch {
      formatters.set(zone, null);
    }
  }

  return formatters.get(zone) ?? null;
}

/** How far `zone` is ahead of UTC at `now`, in minutes; 0 for an unknown or unnamed zone. */
export function offsetMinutes(zone: string | null, now: number): number {
  const format = zone === null ? null : formatter(zone);

  if (format === null) return 0;
  const parts = format.formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((each) => each.type === type)?.value ?? 0);
  const wall = Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute"));

  return Math.round((wall - Math.floor(now / 60_000) * 60_000) / 60_000);
}

/**
 * The cron that fires daily at `minutes` past local midnight in `zone`, at its offset at `now`; in UTC when the zone
 * is unknown. A daylight-saving change moves it an hour until it is booked again.
 */
export function localCron(minutes: number, zone: string | null, now = Date.now()): string {
  const utc = (((minutes - offsetMinutes(zone, now)) % 1440) + 1440) % 1440;

  return `${utc % 60} ${Math.floor(utc / 60)} * * *`;
}

/** The local date in `zone` at `now`, YYYY-MM-DD, and the minutes past its midnight. */
export function localNow(zone: string | null, now: number) {
  const wall = now + offsetMinutes(zone, now) * 60_000;

  return { date: new Date(wall).toISOString().slice(0, 10), minutes: Math.floor(wall / 60_000) % 1440 };
}
