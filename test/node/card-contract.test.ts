import type { TSchema } from "typebox";
import { Check } from "typebox/value";
import { describe, expect, it } from "vitest";
import { cardOf, type UiBlock, type UiCard, type UiCardArgs, UiCardInput } from "../../src/cards/contract.ts";
import { uiExtension } from "../../src/cards/wiring.ts";

/** A card is written against one schema (TypeBox, what the model is given) and read back by another (Effect, what the page draws). These hold the two together. */

type Plain<T> = T extends ReadonlyArray<infer Item> ? ReadonlyArray<Plain<Item>> : T extends object ? { readonly [Key in keyof T]: Plain<T[Key]> } : T;

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

// Both stop the typecheck when a field is in only one of the two, or is another type there.
type SameBlocks = { [Type in UiBlock["type"]]: Same<Plain<Extract<UiBlock, { type: Type }>>, Plain<Extract<UiCardArgs["blocks"][number], { type: Type }>>> };

const sameBlocks = {
  text: true,
  choice: true,
  input: true,
  buttons: true,
  list: true,
  facts: true,
  image: true,
  audio: true,
  video: true,
  page: true,
  status: true,
  routine: true,
  stats: true,
  chart: true,
  table: true,
  tabs: true,
  columns: true
} satisfies SameBlocks;

const sameCard: Same<keyof UiCard, keyof UiCardArgs> = true;

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** The parts of a TypeBox schema these tests read. */
type Rules = {
  readonly type?: string;
  readonly const?: string;
  readonly anyOf?: readonly Rules[];
  readonly items?: Rules;
  readonly properties?: Readonly<Record<string, Rules>>;
  readonly required?: readonly string[];
  readonly minItems?: number;
  readonly maxItems?: number;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly maxLength?: number;
  readonly pattern?: string;
};

// SAFETY: a TypeBox schema is JSON Schema, whose keywords these are.
const rules = (schema: TSchema) => schema as Rules;

const ONE = new Map<string, Json>([["string", "a"], ["boolean", true]]);

function single({ type = "", pattern, minimum = 1 }: Rules): Json {
  if (pattern) return "0123456789abcdef".repeat(2);

  return type === "null" ? null : (ONE.get(type) ?? minimum);
}

/** A value the schema takes, with every optional field in it. */
function full(schema: Rules): Json {
  if (schema.const !== undefined) return schema.const;

  if (schema.anyOf) return full(schema.anyOf[0]!);

  if (schema.type === "object") return Object.fromEntries(Object.entries(schema.properties ?? {}).map(([key, each]) => [key, full(each)]));

  if (schema.type === "array") return Array.from({ length: Math.max(1, schema.minItems ?? 0) }, () => full(schema.items!));

  return single(schema);
}

const copies = (each: Json, length: number) => Array.from({ length }, () => each);

/** Values at and just past each limit of the schema, and with each field gone or of another kind, named by where. */
function edges(schema: Rules, where: string): Array<readonly [string, Json]> {
  const wrong: Array<readonly [string, Json]> = [null, 1.5, "zz", true, [], {}].map((value) => [`${where} = ${JSON.stringify(value)}`, value]);

  if (schema.anyOf) return [...wrong, ...schema.anyOf.flatMap((each, index) => edges(each, `${where}|${index}`))];

  if (schema.type === "object") {
    const whole = Object.fromEntries(Object.entries(schema.properties ?? {}).map(([key, each]) => [key, full(each)]));

    return Object.entries(schema.properties ?? {}).flatMap(([key, each]) => {
      const { [key]: _, ...without } = whole;

      return [[`${where} without ${key}`, without] as const, ...edges(each, `${where}.${key}`).map(([name, value]) => [name, { ...whole, [key]: value }] as const)];
    });
  }

  if (schema.type === "array") {
    const { items, minItems = 0, maxItems = 0 } = schema;
    const sizes = [minItems - 1, minItems, maxItems, maxItems + 1].filter((size) => size >= 0);

    return [...wrong, ...sizes.map((size) => [`${where} × ${size}`, copies(full(items!), size)] as const), ...edges(items!, `${where}[]`).map(([name, value]) => [name, copies(value, Math.max(1, minItems))] as const)];
  }

  const { minimum, maximum, maxLength } = schema;
  const numbers = [minimum, maximum].filter((each) => each !== undefined).flatMap((each) => [each - 1, each, each + 1]);
  const lengths = maxLength === undefined ? [] : ["a".repeat(maxLength), "a".repeat(maxLength + 1)];

  return [...wrong, ...[...numbers, ...lengths].map((value) => [`${where} = ${JSON.stringify(value)}`, value] as const)];
}

const blocks = rules(UiCardInput).properties!.blocks!.items!.anyOf!;

const nameOf = (schema: Rules) => schema.properties!.type!.const!;

describe("the schema the model writes to and the one the page reads with", () => {
  it("have the same fields", () => {
    expect(Object.values(sameBlocks).every(Boolean) && sameCard).toBe(true);
    expect(new Set(blocks.map(nameOf))).toEqual(new Set(Object.keys(sameBlocks)));
  });

  it.each(blocks.map((schema) => [nameOf(schema), schema] as const))("take and refuse the same %s blocks", (name, schema) => {
    const cases = [[`${name}, whole`, full(schema)] as const, ...edges(schema, name)];

    const differ = cases.filter(([, block]) => {
      // SAFETY: `schema` is one of the ui tool's own TypeBox schemas.
      const written = Check(schema as TSchema, block);

      return written !== (cardOf(JSON.stringify({ blocks: [block] })) !== null);
    });

    expect(differ.map(([where]) => where)).toEqual([]);
    expect(cardOf(JSON.stringify({ blocks: [full(schema)] }))?.blocks).toEqual([full(schema)]);
  });

  it("name the same colours, and a colour neither knows reads as none without losing the card", () => {
    const named = rules(UiCardInput).properties!.color!.anyOf!.map((each) => each.const!);
    const text = { type: "text", text: "Hi" };
    const read = (color: Json) => cardOf(JSON.stringify({ title: "T", color, blocks: [text] }));

    expect(named).toEqual(["ink", "clay", "moss", "tide", "plum"]);
    expect(named.map((color) => read(color)?.color)).toEqual(named);
    expect([read("#ff0000"), read("blue"), read(7)]).toEqual(Array.from({ length: 3 }, () => ({ title: "T", blocks: [text] })));
  });
});

describe("what the ui tool tells the model", () => {
  it("names every colour and every picture it can ask for", () => {
    const { description } = uiExtension(() => true).tools![0]!;

    for (const word of ["ink, clay, moss, tide or plum", "line chart", "marks", "stacked bar", "tone", "clock time", "donut", "table", "image", "page", "never 0"]) expect(description).toContain(word);
  });
});
