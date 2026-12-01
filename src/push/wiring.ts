import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { Fetch } from "../providers/contract";
import { type Edge, makeEdge, runOrThrow } from "../core/edge";
import { Sql } from "../core/sql";
import type { PushDevice } from "./contract";
import { Push, type PushParts } from "./push";

export class Pushes {
  readonly #edge: Edge<Push>;
  readonly #parts: PushParts;
  fetch: Fetch = (input, init) => fetch(input, init);

  constructor(storage: DurableObjectStorage, parts: PushParts) {
    this.#parts = parts;
    this.#edge = makeEdge(Push.layer(parts, (input, init) => this.fetch(input, init)).pipe(Layer.provide(Sql.layer(storage))));
    this.#edge.run(Effect.void);
  }

  key(): Promise<string> {
    return this.#parts.vault().vapidKey();
  }

  subscribe(device: PushDevice): void {
    runOrThrow(this.#edge, Push.use((push) => push.subscribe(device)));
  }

  unsubscribe(endpoint: string): void {
    this.#edge.run(Push.use((push) => push.unsubscribe(endpoint)));
  }

  /** Push `text` as `session`'s; `asked`, a reply to the user's own message, doesn't count toward the day's right-away number. */
  async notify(session: string, text: string, asked = false): Promise<void> {
    try {
      await this.#edge.runPromise(Push.use((push) => push.notify(session, text, asked)));
    } catch (error) {
      console.warn("push", error);
    }
  }

  /** Push a Desk brief notification that opens straight to Desk (and focuses `briefId` when given). */
  async notifyDesk(title: string, text: string, briefId?: string): Promise<void> {
    try {
      await this.#edge.runPromise(Push.use((push) => push.notifyDesk(title, text, briefId)));
    } catch (error) {
      console.warn("push", error);
    }
  }
}
