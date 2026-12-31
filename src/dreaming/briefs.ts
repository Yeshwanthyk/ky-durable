import { defineExtension, defineTool, type Extension } from "@earendil-works/pi-durable";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import Type, { type Static } from "typebox";
import { type Edge, makeEdge } from "../core/edge";
import { toolReply as text } from "../core/reply";
import { Sql } from "../core/sql";
import {
  DESK_BRIEF,
  type Brief,
  type BriefDraft,
  type BriefFact,
  type BriefItem,
  type BriefKind,
  type BriefOption,
  type BriefTone
} from "./contract";
import { LookFact, LookItem, LookOption } from "./decide";

const KEEP_MS = 14 * 86_400_000;

const SHOWN_BRIEFS = 40;

const OUTCOMES = 15;

const TITLE_CHARS = 120;

const SUBTITLE_CHARS = 200;

const LABEL_CHARS = 24;

const CTA_CHARS = 60;

const BODY_CHARS = 6000;

const BriefKindSchema = Schema.Literals(["decision", "summary", "draft", "alert"]);

const BriefToneSchema = Schema.Literals(["info", "review", "risk", "done"]);

const BriefStatusSchema = Schema.Literals(["open", "done"]);

const BriefRow = Schema.Struct({
  id: Schema.String,
  ref: Schema.String,
  session: Schema.NullOr(Schema.String),
  kind: BriefKindSchema,
  tone: BriefToneSchema,
  label: Schema.String,
  title: Schema.String,
  subtitle: Schema.String,
  body: Schema.String,
  cta: Schema.String,
  facts: Schema.fromJsonString(Schema.Array(LookFact)),
  options: Schema.fromJsonString(Schema.Array(LookOption)),
  items: Schema.fromJsonString(Schema.Array(LookItem)),
  at: Schema.Number,
  status: BriefStatusSchema,
  answer: Schema.NullOr(Schema.String)
});

const decodeBrief = Schema.decodeUnknownOption(BriefRow);

const CountRow = Schema.Struct({ n: Schema.Number });

const decodeCount = Schema.decodeUnknownOption(CountRow);

const DEFAULT_LABEL: Readonly<Record<BriefKind, string>> = {
  decision: "Decide",
  summary: "Summary",
  draft: "Draft",
  alert: "Heads-up"
};

const DEFAULT_CTA: Readonly<Record<BriefKind, string>> = {
  decision: "Choose an option",
  summary: "Read summary",
  draft: "Review draft",
  alert: "Review"
};

const DEFAULT_TONE: Readonly<Record<BriefKind, BriefTone>> = {
  decision: "review",
  summary: "info",
  draft: "review",
  alert: "risk"
};

const clamp = (value: string | undefined, max: number) => (value ?? "").trim().slice(0, max);

const FACTS = 6;

const REPLY_CHARS = 2000;

const count = (value: number | undefined): value is number => value !== undefined && Number.isInteger(value) && value >= 0;

const cleanFacts = (facts: readonly BriefFact[] | undefined): BriefFact[] =>
  (facts ?? [])
    .map(({ label, value, tone, read, kept }): BriefFact => ({
      label: clamp(label, 40),
      value: clamp(value, 140),
      ...(tone && { tone }),
      ...(count(read) && count(kept) && kept <= read && { read, kept })
    }))
    .filter((fact) => fact.label !== "" || fact.value !== "")
    .slice(0, FACTS);

type MutableOption = { label: string; detail?: string; reply?: string };

type MutableItem = { title: string; detail?: string; meta?: string; body?: string };

/** An item's place in the day; none when its start is no time, and no end that isn't after it. */
function cleanTimes({ at, end, type, usual }: BriefItem): Pick<BriefItem, "at" | "end" | "type" | "usual"> {
  const from = Date.parse(at ?? "");

  if (at === undefined || Number.isNaN(from)) return {};

  return { at, ...(end !== undefined && Date.parse(end) > from && { end }), ...(type && { type }), ...(usual !== undefined && usual > 0 && { usual }) };
}

const cleanOptions = (options: readonly BriefOption[] | undefined): BriefOption[] =>
  (options ?? [])
    .map((option): BriefOption => {
      const cleaned: MutableOption = { label: clamp(option.label, 80) };

      if (option.detail) cleaned.detail = clamp(option.detail, 140);

      if (option.reply) cleaned.reply = clamp(option.reply, REPLY_CHARS);

      return cleaned;
    })
    .filter((option) => option.label !== "")
    .slice(0, 6);

const cleanItems = (items: readonly BriefItem[] | undefined): BriefItem[] =>
  (items ?? [])
    .map((item): BriefItem => {
      const cleaned: MutableItem = { title: clamp(item.title, 100) };

      if (item.detail) cleaned.detail = clamp(item.detail, 180);

      if (item.meta) cleaned.meta = clamp(item.meta, 40);

      if (item.body) cleaned.body = clamp(item.body, 2000);

      return { ...cleaned, ...cleanTimes(item) };
    })
    .filter((item) => item.title !== "")
    .slice(0, 12);

class BriefStore extends Context.Service<
  BriefStore,
  {
    readonly post: (draft: BriefDraft, at: number) => Effect.Effect<boolean>;
    readonly get: (id: string) => Effect.Effect<Brief | undefined>;
    /**
     * What the Desk shows: the open briefs posted since then, so an old one lapses unanswered, and those handled since.
     * A decision on a work map item doesn't lapse: it closes with its item.
     */
    readonly list: (since: number) => Effect.Effect<Brief[]>;
    /** Newest first: the briefs the user answered since then, and the decisions and drafts they let lapse before `lapsed`. */
    readonly outcomes: (since: number, lapsed: number) => Effect.Effect<Brief[]>;
    readonly openCount: (since: number) => Effect.Effect<number>;
    readonly act: (id: string, answer: string | null, at: number) => Effect.Effect<Brief | undefined>;
    /** Close the open briefs on `ref`, whose thing is settled, at the time it was. */
    readonly settle: (ref: string, at: number) => Effect.Effect<boolean>;
    /** Open again the briefs `settle` closed at that time. */
    readonly unsettle: (ref: string, at: number) => Effect.Effect<boolean>;
    readonly reopen: (id: string) => Effect.Effect<Brief | undefined>;
  }
>()("ky/dreaming/Briefs") {
  static readonly layer = Layer.effect(
    BriefStore,
    Effect.gen(function* () {
      const sql = yield* Sql;
      const exec = (query: string, ...params: SqlStorageValue[]) => Effect.orDie(sql.exec(query, ...params));

      const decode = (rows: readonly Readonly<Record<string, SqlStorageValue>>[]) =>
        rows.flatMap((row): Brief[] => Option.toArray(decodeBrief(row)));

      // verdict and note held ratings before ky_post_verdicts did (Verdicts.adoptBriefs); nothing writes them now.
      yield* exec(`CREATE TABLE IF NOT EXISTS ky_briefs (
        id TEXT PRIMARY KEY,
        ref TEXT NOT NULL,
        session TEXT,
        kind TEXT NOT NULL,
        tone TEXT NOT NULL,
        label TEXT NOT NULL,
        title TEXT NOT NULL,
        subtitle TEXT NOT NULL,
        body TEXT NOT NULL,
        cta TEXT NOT NULL,
        facts TEXT NOT NULL,
        options TEXT NOT NULL,
        items TEXT NOT NULL,
        at INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'open',
        answer TEXT,
        verdict TEXT,
        note TEXT)`);

      // When a handled brief was posted, for Undo to give back: `at` becomes when it was handled.
      if (!(yield* exec("PRAGMA table_info(ky_briefs)")).some((column) => column.name === "posted_at")) yield* exec("ALTER TABLE ky_briefs ADD COLUMN posted_at INTEGER");

      const get = (id: string) => Effect.map(exec("SELECT * FROM ky_briefs WHERE id = ?", id), (rows) => decode(rows)[0]);

      return BriefStore.of({
        post: Effect.fn("Briefs.post")(function* (draft, at) {
          const title = clamp(draft.title, TITLE_CHARS);

          if (title === "") return false;

          yield* exec("DELETE FROM ky_briefs WHERE at < ?", at - KEEP_MS);
          const before = (yield* exec("SELECT 1 FROM ky_briefs WHERE id = ?", draft.id)).length;

          if (before > 0) return false;

          // One open brief a thing: news on it takes the place of what the Desk said before. Each summary stands alone.
          if (draft.ref !== "summary") yield* exec("DELETE FROM ky_briefs WHERE ref = ? AND status = 'open'", draft.ref);

          const label = clamp(draft.label, LABEL_CHARS) || DEFAULT_LABEL[draft.kind];
          const cta = clamp(draft.cta, CTA_CHARS) || DEFAULT_CTA[draft.kind];
          const tone = draft.tone ?? DEFAULT_TONE[draft.kind];

          yield* exec(
            `INSERT OR IGNORE INTO ky_briefs
              (id, ref, session, kind, tone, label, title, subtitle, body, cta, facts, options, items, at, status)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open')`,
            draft.id,
            draft.ref,
            draft.session ?? null,
            draft.kind,
            tone,
            label,
            title,
            clamp(draft.subtitle, SUBTITLE_CHARS),
            clamp(draft.body, BODY_CHARS),
            cta,
            JSON.stringify(cleanFacts(draft.facts)),
            JSON.stringify(cleanOptions(draft.options)),
            JSON.stringify(cleanItems(draft.items)),
            at
          );

          return true;
        }),
        get,
        list: Effect.fn("Briefs.list")(function* (since) {
          const open = yield* exec(
            `SELECT * FROM ky_briefs WHERE status = 'open' AND (at >= ? OR (kind = 'decision' AND ref LIKE 'map:%'))
             ORDER BY CASE tone WHEN 'risk' THEN 0 WHEN 'review' THEN 1 WHEN 'info' THEN 2 ELSE 3 END, at DESC
             LIMIT ?`,
            since,
            SHOWN_BRIEFS
          );

          const handled = yield* exec(
            "SELECT * FROM ky_briefs WHERE status = 'done' AND at >= ? ORDER BY at DESC LIMIT ?",
            since,
            SHOWN_BRIEFS
          );

          return [...decode(open), ...decode(handled)];
        }),
        outcomes: (since, lapsed) =>
          Effect.map(
            exec(
              `SELECT * FROM ky_briefs WHERE at >= ? AND ((status = 'done' AND answer IS NOT NULL) OR (status = 'open' AND kind IN ('decision', 'draft') AND NOT (kind = 'decision' AND ref LIKE 'map:%') AND at < ?))
               ORDER BY at DESC LIMIT ?`,
              since,
              lapsed,
              OUTCOMES
            ),
            decode
          ),
        openCount: (since) =>
          Effect.map(exec("SELECT COUNT(*) AS n FROM ky_briefs WHERE status = 'open' AND at >= ?", since), ([row]) =>
            Option.getOrElse(
              Option.map(decodeCount(row), ({ n }) => n),
              () => 0
            )
          ),
        act: Effect.fn("Briefs.act")(function* (id, answer, at) {
          const existing = yield* get(id);

          if (existing === undefined) return undefined;

          yield* exec("UPDATE ky_briefs SET status = 'done', answer = ?, posted_at = COALESCE(posted_at, at), at = ? WHERE id = ?", answer === null ? null : clamp(answer, 120) || "Done", Math.max(existing.at, at), id);

          return yield* get(id);
        }),
        settle: (ref, at) =>
          Effect.map(exec("UPDATE ky_briefs SET status = 'done', posted_at = at, at = ? WHERE ref = ? AND status = 'open' RETURNING id", at, ref), (rows) => rows.length > 0),
        unsettle: (ref, at) =>
          Effect.map(
            exec("UPDATE ky_briefs SET status = 'open', at = COALESCE(posted_at, at), posted_at = NULL WHERE ref = ? AND status = 'done' AND answer IS NULL AND at = ? RETURNING id", ref, at),
            (rows) => rows.length > 0
          ),
        reopen: Effect.fn("Briefs.reopen")(function* (id) {
          const reopened = yield* exec("UPDATE ky_briefs SET status = 'open', at = COALESCE(posted_at, at), posted_at = NULL WHERE id = ? AND status = 'done' AND answer IS NULL RETURNING *", id);

          return decode(reopened)[0];
        })
      });
    })
  );
}

export class Briefs {
  readonly #edge: Edge<BriefStore>;
  readonly #listeners = new Set<() => void>();

  constructor(storage: DurableObjectStorage) {
    this.#edge = makeEdge(BriefStore.layer.pipe(Layer.provide(Sql.layer(storage))));
    this.#edge.run(Effect.void);
  }

  onChange(listener: () => void): void {
    this.#listeners.add(listener);
  }

  #changed(): void {
    for (const listener of this.#listeners) listener();
  }

  post(draft: BriefDraft, at = Date.now()): boolean {
    const posted = this.#edge.run(BriefStore.use((store) => store.post(draft, at)));

    if (posted) this.#changed();

    return posted;
  }

  get(id: string): Brief | undefined {
    return this.#edge.run(BriefStore.use((store) => store.get(id)));
  }

  list(since: number): Brief[] {
    return this.#edge.run(BriefStore.use((store) => store.list(since)));
  }

  /** What the user did with ky's briefs since `since`: answered, or left until they lapsed. */
  outcomes(since: number, lapsed: number): Brief[] {
    return this.#edge.run(BriefStore.use((store) => store.outcomes(since, lapsed)));
  }

  openCount(since: number): number {
    return this.#edge.run(BriefStore.use((store) => store.openCount(since)));
  }

  /** Handle a brief: `answer` is what the user picked and ky was told, null when they only ticked it off. */
  act(id: string, answer: string | null, at = Date.now()): Brief | undefined {
    const updated = this.#edge.run(BriefStore.use((store) => store.act(id, answer, at)));

    if (updated !== undefined) this.#changed();

    return updated;
  }

  settle(ref: string, at: number): void {
    if (this.#edge.run(BriefStore.use((store) => store.settle(ref, at)))) this.#changed();
  }

  unsettle(ref: string, at: number): void {
    if (this.#edge.run(BriefStore.use((store) => store.unsettle(ref, at)))) this.#changed();
  }

  /** Take back a plain Done; nothing for a brief whose answer was sent on. */
  reopen(id: string): Brief | undefined {
    const reopened = this.#edge.run(BriefStore.use((store) => store.reopen(id)));

    if (reopened !== undefined) this.#changed();

    return reopened;
  }
}

export const outcomeLine = (brief: Brief) => `- "${brief.title}" (${brief.label}, ${brief.ref}): ${brief.answer === null ? "left unanswered until it lapsed" : `answered "${brief.answer}"`}${brief.options.length === 0 ? "" : `; offered ${brief.options.map((option) => option.label).join(", ")}`}`;

const BriefToolParams = Type.Object({
  kind: Type.Union([Type.Literal("decision"), Type.Literal("summary"), Type.Literal("draft"), Type.Literal("alert")]),
  title: Type.String({ description: "Short row title, e.g. 'Maya Chen-Whitfield' or 'A lease, an invoice and a deck'." }),
  subtitle: Type.Optional(Type.String({ description: "One scannable line under the title." })),
  label: Type.Optional(Type.String({ description: "1-2 word kind label, e.g. 'Invite', 'Clash', 'Summary', 'Draft'." })),
  tone: Type.Optional(Type.Union([Type.Literal("info"), Type.Literal("review"), Type.Literal("risk"), Type.Literal("done")])),
  cta: Type.Optional(Type.String({ description: "Short action hint, e.g. 'Pick a time' or 'Read today's summary'." })),
  body: Type.Optional(Type.String({ description: "Optional markdown detail shown when the row is opened." })),
  facts: Type.Optional(
    Type.Array(Type.Object({ label: Type.String(), value: Type.String() }), {
      maxItems: 4,
      description: "Up to 4 compact key facts shown on the row."
    })
  ),
  options: Type.Optional(
    Type.Array(
      Type.Object({
        label: Type.String(),
        detail: Type.Optional(Type.String()),
        reply: Type.Optional(Type.String({ description: "Instruction sent to ky when the user picks this option." }))
      }),
      { maxItems: 6, description: "1-tap choices for decision or draft briefs." }
    )
  ),
  items: Type.Optional(
    Type.Array(
      Type.Object({
        title: Type.String(),
        detail: Type.Optional(Type.String()),
        meta: Type.Optional(Type.String()),
        body: Type.Optional(Type.String())
      }),
      { maxItems: 12, description: "Individual documents/updates inside a summary brief." }
    )
  )
});

type BriefToolArgs = Static<typeof BriefToolParams>;

/** Tool letting ky, routines, dreams and subagents post structured visual briefs to the Desk. */
export function briefExtension(briefs: Briefs, onPosted: (draft: BriefDraft) => void): Extension {
  const tool = defineTool({
    name: DESK_BRIEF,
    description:
      "Post a structured brief to the user's Desk (Today's work) instead of sending a long wall of text in chat. Use only when you have completed work, a concrete decision with real options, or a verified finding with actual user impact. Never post an unchecked or speculative heads-up: if you have not verified that it affects the user, check it first or do not post at all.",
    parameters: BriefToolParams,
    async execute(args: BriefToolArgs, api) {
      const session = String(api.conversationId);
      const id = `brief:${session}:${crypto.randomUUID().slice(0, 8)}`;

      const draft: BriefDraft = {
        id,
        // Its own ref, not its chat's: a 👎 is about this brief, never about every brief from that chat.
        ref: id,
        session,
        kind: args.kind,
        tone: args.tone,
        label: args.label,
        title: args.title,
        subtitle: args.subtitle,
        body: args.body,
        cta: args.cta,
        facts: args.facts,
        options: args.options,
        items: args.items
      };

      const posted = briefs.post(draft);

      if (posted) onPosted(draft);

      return text(posted ? `Posted brief "${draft.title}" to Desk (${id}).` : "Brief was not posted.");
    }
  });

  return defineExtension({
    name: "desk-brief",
    tools: [tool]
  });
}
