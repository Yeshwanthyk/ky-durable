import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { type Edge, makeEdge } from "../core/edge";
import { Sql } from "../core/sql";
import { ChatState, type ChatStates } from "../chats/contract";
import type { RunInput, Said, SaidMark, SearchOptions } from "./contract";
import { Index, ownOf, PLACED, placedAround, placedOf, requestsOf } from "./history";

const WROTE_SINCE = 20;

const Id = Schema.Struct({ id: Schema.NullOr(Schema.Number) });

const idsOf = (cursor: SqlStorageCursor<Record<string, SqlStorageValue>>) => cursor.toArray().flatMap((row) => Schema.decodeUnknownSync(Id)(row).id ?? []);

export function placedBy(sql: SqlStorage, users: readonly number[]): ReadonlyMap<number, string | undefined> {
  if (users.length === 0) return new Map();

  return requestsOf(sql.exec(PLACED, ...placedAround(users)), users);
}

export function ownMessages(sql: SqlStorage, users: readonly number[]): ReadonlySet<number> {
  return ownOf(placedBy(sql, users));
}

export function startedByUser(sql: SqlStorage, conversation: string): boolean {
  const [newest] = idsOf(sql.exec("SELECT max(id) AS id FROM pi_entries WHERE conversation_id = ? AND json_extract(record, '$.kind') = 'pi.user'", Number(conversation)));

  return newest !== undefined && ownMessages(sql, [newest]).has(newest);
}

/** Whether `conversation` took in the input submitted as `request`: the harness placed it, so a run has read it. */
export function tookIn(sql: SqlStorage, conversation: string, request: string): boolean {
  return (
    sql
      .exec(
        `SELECT 1 FROM pi_submissions WHERE conversation_id = ? AND json_extract(record, '$.requestId') = ? AND json_extract(record, '$.entry') IS NOT NULL LIMIT 1`,
        Number(conversation),
        request
      )
      .toArray().length > 0
  );
}

export function runOpener(sql: SqlStorage, conversation: string, before = Number.MAX_SAFE_INTEGER): number | undefined {
  const [opener] = idsOf(
    sql.exec(
      `SELECT id FROM pi_entries WHERE conversation_id = ? AND id < ? AND json_extract(record, '$.kind') IN ('pi.user', 'pi.reset')
       ORDER BY id DESC LIMIT 1`,
      Number(conversation),
      before
    )
  );

  return opener;
}

export function runInputs(sql: SqlStorage, conversation: string): readonly RunInput[] {
  return sql
    .exec(
      `SELECT json_extract(record, '$.entry') AS entry, json_extract(record, '$.requestId') AS request FROM pi_submissions
       WHERE conversation_id = ? AND status = 'placed' ORDER BY entry`,
      Number(conversation)
    )
    .toArray()
    .flatMap((raw) => Option.toArray(Option.map(placedOf(raw), (row) => ({ entry: row.entry, request: row.request ?? undefined }))));
}

const ChatStateRow = Schema.Struct({ session: Schema.String, state: ChatState });

/**
 * What each of `sessions` is doing, read from what pi keeps of its turns: a message still open is `working`, the last
 * one ending in an error is `failed`, and a turn that ended on a card is `asking`. An idle chat is left out.
 */
export function chatStates(sql: SqlStorage, sessions: readonly string[]): ChatStates {
  const rows = sql
    .exec(
      `SELECT session, state FROM (
         SELECT value AS session, CASE
           WHEN EXISTS (SELECT 1 FROM pi_submissions WHERE conversation_id = CAST(value AS INTEGER) AND status IN ('queued', 'placed')) THEN 'working'
           WHEN (SELECT status = 'unanswered' AND json_extract(record, '$.reason') NOT IN ('aborted', 'reset') FROM pi_submissions
                 WHERE conversation_id = CAST(value AS INTEGER) AND json_extract(record, '$.entry') IS NOT NULL ORDER BY id DESC LIMIT 1) THEN 'failed'
           WHEN (SELECT json_extract(record, '$.model[0].toolName') = 'ui' AND json_extract(record, '$.model[0].isError') = 0 FROM pi_entries
                 WHERE conversation_id = CAST(value AS INTEGER) AND json_extract(record, '$.model[0].role') IS NOT NULL ORDER BY id DESC LIMIT 1) THEN 'asking'
         END AS state FROM json_each(?)
       ) WHERE state IS NOT NULL`,
      JSON.stringify(sessions)
    )
    .toArray();

  return Object.fromEntries(rows.map((row) => Schema.decodeUnknownSync(ChatStateRow)(row)).map(({ session, state }) => [session, state]));
}

export function wroteSince(sql: SqlStorage, conversation: string, at: number): boolean {
  const users = idsOf(
    sql.exec(
      `SELECT id FROM pi_entries WHERE conversation_id = ? AND json_extract(record, '$.kind') = 'pi.user'
       AND json_extract(record, '$.model[0].timestamp') > ? ORDER BY id DESC LIMIT ?`,
      Number(conversation),
      at,
      WROTE_SINCE
    )
  );

  return ownMessages(sql, users).size > 0;
}

export class History {
  readonly #edge: Edge<Index>;

  constructor(storage: DurableObjectStorage, isChat: (session: string) => boolean, name: (session: string) => string) {
    this.#edge = makeEdge(Index.layer({ isChat, name }).pipe(Layer.provide(Sql.layer(storage))));
    this.#edge.run(Effect.void);
  }

  search(query: string, options: SearchOptions = {}): string {
    return this.#edge.run(Index.use((index) => index.search(query, options)));
  }

  since(from: SaidMark, chars: number, now?: number, newest = false): Said {
    return this.#edge.run(Index.use((index) => index.since(from, chars, now, newest)));
  }

  latest(session: string): string | null {
    return this.#edge.run(Index.use((index) => index.latest(session)));
  }

  rebuild(): void {
    this.#edge.run(Index.use((index) => index.rebuild));
  }
}
