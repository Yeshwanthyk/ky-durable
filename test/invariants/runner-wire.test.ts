import * as Schema from "effect/Schema";
import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { PROTOCOL, WIRE } from "../../src/machines/contract";

/**
 * Each PROTOCOL's wires, oldest first. A change either side of a runner that hasn't been upgraded can't
 * read takes a bump; a backward-compatible change (an optional key whose support hello reports, or
 * dropping unused http_* frames while decodeReport ignores any an older runner sends) may join its
 * PROTOCOL's list instead.
 */
const SHIPPED = {
  3: ["11ecd029f0034a2f"],
  4: ["ec835234f6de543c", "60548f3de57e990b", "6f578e0dd1902066"]
} as const satisfies Record<number, readonly string[]>;

it("changes the runner's wire only with a PROTOCOL bump", () => {
  const hash = createHash("sha256").update(JSON.stringify(Object.entries(WIRE).map(([name, schema]) => [name, Schema.toRepresentation(schema)]))).digest("hex").slice(0, 16);

  expect(hash, `The runner's wire changed under PROTOCOL ${PROTOCOL}: bump it in src/machines/runner-protocol.ts and pin ${hash} to the new number here.`).toBe(SHIPPED[PROTOCOL].at(-1));
});
