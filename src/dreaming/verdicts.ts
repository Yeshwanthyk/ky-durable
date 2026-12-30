import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { type Edge, makeEdge, type Refusable } from "../core/edge";
import { isRefusal, type Result } from "../core/refusal";
import { Sql } from "../core/sql";
import { NEVER_AGAIN, PostVerdict, type PostVerdicts, VERDICT_REASON_CHARS, type VerdictInput } from "./contract";
import { SurfacedStore } from "./surfaced";

/** What the page and the rate count: the last 30 days. */
export const VERDICTS_MS = 30 * 86_400_000;

const KEEP_MS = 90 * 86_400_000;

/** What is kept: the user's rating, or that they ticked a Desk brief off without rating it. */
const KeptVerdict = Schema.Literals([...PostVerdict.literals, "done"]);

const VerdictRow = Schema.Struct({
  item: Schema.String,
  kind: Schema.String,
  ref: Schema.String,
  text: Schema.String,
  verdict: KeptVerdict,
  reason: Schema.NullOr(Schema.String),
  at: Schema.Number
});

/** A post the user judged or ticked off: what ky said, on what ref, and their verdict. */
export type Judged = typeof VerdictRow.Type;

const decodeRow = Schema.decodeUnknownOption(VerdictRow);

/**
 * The ratings that say never again and still stand: only a 👍 on the ref after it takes one back. Every summary has the
 * ref "summary", so there each stands for itself.
 */
const STANDING = `SELECT * FROM ky_post_verdicts AS v WHERE verdict = 'not-useful' AND reason = ? AND NOT EXISTS (
  SELECT 1 FROM ky_post_verdicts AS later
  WHERE later.ref = v.ref AND v.ref != 'summary' AND later.verdict = 'useful' AND later.at >= v.at)`;

class NotAPost
  extends Schema.TaggedError<NotAPost>()("NotAPost", {
    item: Schema.String
  })
  implements Refusable
{
  get refusal(): string {
    return `ky posted nothing as ${this.item}.`;
  }
}

class BadVerdict extends Schema.TaggedError<BadVerdict>()("BadVerdict", {}) implements Refusable {
  get refusal(): string {
    return `A verdict is useful or not-useful on a post, with a reason of at most ${VERDICT_REASON_CHARS} characters.`;
  }
}

const nowOr = (now: number | undefined) => (now === undefined ? Clock.currentTimeMillis : Effect.succeed(now));

class VerdictStore extends Context.Service<
  VerdictStore,
  {
    readonly judge: (input: Option.Option<VerdictInput>, now: number | undefined) => Effect.Effect<PostVerdicts, NotAPost | BadVerdict>;
    readonly view: (now: number | undefined) => Effect.Effect<PostVerdicts>;
    readonly done: (item: string, now: number | undefined) => Effect.Effect<void>;
    readonly undo: (item: string, which: "rating" | "done") => Effect.Effect<void>;
    readonly adoptBriefs: Effect.Effect<void>;
    readonly recent: (limit: number) => Effect.Effect<Judged[]>;
    readonly since: (from: number, verdict: Judged["verdict"], limit: number) => Effect.Effect<Judged[]>;
    readonly unwanted: (from: number) => Effect.Effect<Map<string, number>>;
    readonly never: Effect.Effect<Judged[]>;
    readonly prune: (now: number | undefined) => Effect.Effect<number>;
  }
>()("ky/dreaming/Verdicts") {
  static readonly layer = Layer.effect(
    VerdictStore,
    Effect.gen(function* () {
      const sql = yield* Sql;
      const surfaced = yield* SurfacedStore;
      const exec = (query: string, ...params: SqlStorageValue[]) => Effect.orDie(sql.exec(query, ...params));
      const rows = (query: string, ...params: SqlStorageValue[]) => Effect.map(exec(query, ...params), (found) => found.flatMap((row) => Option.toArray(decodeRow(row))));

      yield* exec(`CREATE TABLE IF NOT EXISTS ky_post_verdicts (
        item TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        ref TEXT NOT NULL,
        text TEXT NOT NULL,
        verdict TEXT NOT NULL,
        reason TEXT,
        at INTEGER NOT NULL)`);
      yield* exec("CREATE INDEX IF NOT EXISTS ky_post_verdicts_at ON ky_post_verdicts (at)");

      const view = Effect.fn("Verdicts.view")(function* (at: number | undefined) {
        const now = yield* nowOr(at);
        const judged = yield* rows("SELECT * FROM ky_post_verdicts WHERE verdict != 'done' AND at >= ? ORDER BY at DESC, item", now - VERDICTS_MS);

        return {
          verdicts: judged.flatMap(({ item, text, verdict, reason }) => (verdict === "done" ? [] : [{ item, text, verdict, reason }])),
          useful: judged.filter((row) => row.verdict === "useful").length,
          judged: judged.length
        } satisfies PostVerdicts;
      });

      return VerdictStore.of({
        judge: Effect.fn("Verdicts.judge")(function* (decoded, at) {
          const input = yield* Option.match(decoded, { onNone: () => Effect.fail(new BadVerdict()), onSome: Effect.succeed });
          const post = yield* surfaced.post(input.item);

          if (Option.isNone(post)) return yield* new NotAPost({ item: input.item });
          const now = yield* nowOr(at);
          const reason = input.verdict === "useful" ? null : (input.reason ?? "").replace(/\s+/g, " ").trim() || null;
          yield* exec(
            "INSERT INTO ky_post_verdicts (item, kind, ref, text, verdict, reason, at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (item) DO UPDATE SET verdict = excluded.verdict, reason = excluded.reason, at = excluded.at",
            input.item,
            post.value.kind,
            post.value.ref,
            post.value.text,
            input.verdict,
            reason,
            now
          );

          return yield* view(now);
        }),
        view,
        done: Effect.fn("Verdicts.done")(function* (item, at) {
          const post = yield* surfaced.post(item);

          if (Option.isNone(post)) return;
          const now = yield* nowOr(at);
          yield* exec(
            "INSERT INTO ky_post_verdicts (item, kind, ref, text, verdict, reason, at) VALUES (?, ?, ?, ?, 'done', NULL, ?) ON CONFLICT (item) DO NOTHING",
            item,
            post.value.kind,
            post.value.ref,
            post.value.text,
            now
          );
        }),
        undo: (item, which) => Effect.asVoid(exec("DELETE FROM ky_post_verdicts WHERE item = ? AND (verdict = 'done') = ?", item, which === "done" ? 1 : 0)),
        // Clearing the brief's own rating is what makes a second run find nothing to move.
        adoptBriefs: Effect.gen(function* () {
          yield* exec("UPDATE ky_briefs SET ref = id WHERE ref LIKE 'session:%'");
          yield* exec(
            `INSERT INTO ky_post_verdicts (item, kind, ref, text, verdict, reason, at)
             SELECT id, 'look', ref, title,
               CASE verdict WHEN 'noise' THEN 'not-useful' ELSE verdict END,
               CASE verdict WHEN 'noise' THEN nullif(trim(substr(note, 1, ?)), '') END,
               at
             FROM ky_briefs WHERE verdict IS NOT NULL
             ON CONFLICT (item) DO NOTHING`,
            VERDICT_REASON_CHARS
          );
          yield* exec("UPDATE ky_briefs SET verdict = NULL, note = NULL WHERE verdict IS NOT NULL");
        }),
        recent: (limit) => rows("SELECT * FROM ky_post_verdicts WHERE verdict != 'done' ORDER BY at DESC, item LIMIT ?", limit),
        since: (from, verdict, limit) => rows("SELECT * FROM ky_post_verdicts WHERE verdict = ? AND at >= ? ORDER BY at DESC, item LIMIT ?", verdict, from, limit),
        // A ref's latest verdict stands: a 👍 after a 👎 takes the 👎 back.
        unwanted: (from) =>
          Effect.map(
            rows("SELECT * FROM ky_post_verdicts WHERE verdict != 'done' AND at >= ? ORDER BY at, item", from),
            (judged) => new Map([...new Map(judged.map((row) => [row.ref, row])).values()].flatMap((row) => (row.verdict === "not-useful" ? [[row.ref, row.at] as const] : [])))
          ),
        never: rows(`${STANDING} ORDER BY at, item`, NEVER_AGAIN),
        // A never-again keeps for as long as it stands.
        prune: Effect.fn("Verdicts.prune")(function* (at) {
          const now = yield* nowOr(at);

          return (yield* exec(`DELETE FROM ky_post_verdicts WHERE at < ? AND item NOT IN (SELECT item FROM (${STANDING})) RETURNING item`, now - KEEP_MS, NEVER_AGAIN)).length;
        })
      });
    })
  );
}

export class Verdicts {
  readonly #edge: Edge<VerdictStore>;
  readonly #listeners = new Set<() => void>();

  constructor(storage: DurableObjectStorage) {
    this.#edge = makeEdge(VerdictStore.layer.pipe(Layer.provide(SurfacedStore.layer), Layer.provide(Sql.layer(storage))));
    this.#edge.run(Effect.void);
  }

  onChange(listener: () => void): void {
    this.#listeners.add(listener);
  }

  #changed(): void {
    for (const listener of this.#listeners) listener();
  }

  /** The user's verdict on a post, as the page sent it: every verdict of the last 30 days after it, or why not. */
  judge(input: Option.Option<VerdictInput>, now?: number): Result<PostVerdicts> {
    const judged = this.#edge.run(VerdictStore.use((store) => store.judge(input, now)));

    if (!isRefusal(judged)) this.#changed();

    return judged;
  }

  /** The user ticked a Desk brief off; a rating they gave it stands. */
  done(item: string, now?: number): void {
    this.#edge.run(VerdictStore.use((store) => store.done(item, now)));
  }

  /** Take back the user's rating of a post, or that they ticked it off; the other stays. */
  undo(item: string, which: "rating" | "done"): void {
    this.#edge.run(VerdictStore.use((store) => store.undo(item, which)));
    this.#changed();
  }

  /** Move the ratings an older ky kept with the briefs themselves here, once; ky_briefs must exist. */
  adoptBriefs(): void {
    this.#edge.run(VerdictStore.use((store) => store.adoptBriefs));
  }

  view(now?: number): PostVerdicts {
    return this.#edge.run(VerdictStore.use((store) => store.view(now)));
  }

  /** The latest ratings, newest first. */
  recent(limit: number): Judged[] {
    return this.#edge.run(VerdictStore.use((store) => store.recent(limit)));
  }

  since(from: number, verdict: Judged["verdict"], limit: number): Judged[] {
    return this.#edge.run(VerdictStore.use((store) => store.since(from, verdict, limit)));
  }

  /** Each ref whose latest verdict since `from` is 👎, and when. */
  unwanted(from: number): Map<string, number> {
    return this.#edge.run(VerdictStore.use((store) => store.unwanted(from)));
  }

  /** What the user said never to bring up again, and has not taken back, oldest first. */
  never(): Judged[] {
    return this.#edge.run(VerdictStore.use((store) => store.never));
  }

  prune(now?: number): number {
    return this.#edge.run(VerdictStore.use((store) => store.prune(now)));
  }
}

const POST_CHARS = 120;

const VERDICT_WORDS: Readonly<Record<Judged["verdict"], string>> = { useful: "👍 useful", "not-useful": "👎 not useful", done: "✓ done" };

const abbreviated = (text: string) => (text.length <= POST_CHARS ? text : `${text.slice(0, POST_CHARS - 1)}…`);

/** A judged post as a prompt reads it: the verdict, what was said, its ref and the reason. */
export const verdictLine = (row: Judged) =>
  `- ${VERDICT_WORDS[row.verdict]}: "${abbreviated(row.text)}" (${row.ref}, ${new Date(row.at).toISOString().slice(0, 10)})${row.reason === null ? "" : `: ${row.reason}`}`;
