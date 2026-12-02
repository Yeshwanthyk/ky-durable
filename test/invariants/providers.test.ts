import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { isProviderFailure } from "../../src/providers/breaker";
import { CLAUDE_TOKEN_HERE, CONTEXT_WINDOW } from "../../src/providers/contract";
import type { Purpose } from "../../src/settings/contract";
import { ANTHROPIC_KEY, CHATGPT_ACCOUNT, CHATGPT_TOKEN, OPENAI_KEY } from "../fakes/vendors";
import { budget, type Json } from "../parity/kit";
import {
  aChoice,
  COOLDOWN_MS,
  DEVICE,
  DEVICE_ANSWERS,
  LOGIN,
  OPENCODE_KEY,
  POLL_ANSWERS,
  REFRESH_ANSWERS,
  REPLIES,
  START,
  World
} from "../parity/providers/world";

const words = {
  noVendor: (id: string) => `ky has no vendor "${id}".`,
  noKey: (vendor: string) => `Paste your ${vendor} API key.`,
  refused: (vendor: string) => `${vendor} refused the key: `,
  unfinished: (vendor: string, reason: string) => `${vendor} didn't finish the test call (${reason}). Try again.`,
  noKeyToRemove: (id: string) => `${id} has no API key to remove.`,
  noProvider: "No model provider is enabled."
};

const VENDORS = ["anthropic", "openai", "opencode-go"] as const;

type VendorId = (typeof VENDORS)[number];

const VENDOR_NAMES = { anthropic: "Anthropic", openai: "OpenAI", "opencode-go": "OpenCode Go" } as const satisfies Record<VendorId, string>;

const VENDOR_KEYS = { anthropic: ANTHROPIC_KEY, openai: OPENAI_KEY, "opencode-go": OPENCODE_KEY } as const satisfies Record<VendorId, string>;

const threw = Schema.decodeUnknownOption(Schema.Struct({ threw: Schema.String }));

const refusal = (answer: Json) => Option.getOrUndefined(Option.map(threw(answer), (each) => each.threw));

const runs = () => ({ numRuns: Math.max(10, Math.round(budget().numRuns / 5)), seed: budget().seed });

const aVendor = fc.constantFrom(...VENDORS);

function fresh() {
  const time = { at: START };

  return { world: new World({ now: () => time.at }), time };
}

const providerIds = (world: World) => world.models.catalog().map((provider) => provider.id);

const stored = (world: World) => world.db.prepare("SELECT id, kind, vendor, machine, port, api, label, enabled FROM ky_providers ORDER BY rowid").all();

async function ask(world: World, purpose: Purpose = "main"): Promise<Json> {
  return world.apply({ kind: "ask", purpose, text: "hello", maxTokens: 16 });
}

describe("adding a key", () => {
  it("refuses a vendor ky doesn't have, naming it", () =>
    fc.assert(
      fc.asyncProperty(
        fc.string().filter((id) => !VENDORS.some((vendor) => vendor === id)),
        async (vendor) => {
          const { world } = fresh();

          expect(await world.models.addKey(vendor, ANTHROPIC_KEY)).toEqual({ refused: words.noVendor(vendor) });
          expect(world.vaultLog).toEqual([]);
          expect(world.calls).toEqual([]);
        }
      ),
      runs()
    ));

  it("refuses a blank key, naming the vendor, and calls nobody", () =>
    fc.assert(
      fc.asyncProperty(aVendor, fc.stringMatching(/^[ \t\n]*$/), async (vendor, key) => {
        const { world } = fresh();

        expect(await world.models.addKey(vendor, key)).toEqual({ refused: words.noKey(VENDOR_NAMES[vendor]) });
        expect(world.calls).toEqual([]);
      }),
      runs()
    ));

  it("turns a Claude subscription token away to Subscriptions, and calls nobody", () =>
    fc.assert(
      fc.asyncProperty(fc.string(), fc.string(), async (before, after) => {
        const { world } = fresh();

        expect(await world.models.addKey("anthropic", `${before}sk-ant-oat${after}`)).toEqual({ refused: CLAUDE_TOKEN_HERE });
        expect(world.calls).toEqual([]);
      }),
      runs()
    ));

  it("keeps a key only when the vendor's test call answers, else refuses with what the vendor said and keeps nothing", () =>
    fc.assert(
      fc.asyncProperty(fc.constantFrom("anthropic" as const, "openai" as const), fc.boolean(), async (vendor, right) => {
        const { world } = fresh();
        const answer = await world.models.addKey(vendor, right ? VENDOR_KEYS[vendor] : "wrong");

        if (right) {
          expect(answer).toEqual({});
          expect(world.keys.get(vendor)).toEqual({ apiKey: VENDOR_KEYS[vendor] });
          expect(providerIds(world)).toContain(vendor);
        } else {
          expect(answer.refused?.startsWith(words.refused(VENDOR_NAMES[vendor]))).toBe(true);
          expect(world.keys.size).toBe(0);
          expect(stored(world).map((row) => row.id)).toEqual(["workers-ai"]);
        }
      }),
      runs()
    ));

  it("refuses a key whose test call doesn't finish, saying how it stopped", async () => {
    const { world } = fresh();

    world.reply = { tool: "multiply", args: { n: 2 } };

    expect(await world.models.addKey("opencode-go", OPENCODE_KEY)).toEqual({ refused: words.unfinished("OpenCode Go", "toolUse") });
    expect(world.keys.size).toBe(0);
  });

  it("stores a kept key's provider as an enabled api-key row under the vendor's id and name, its key only in the vault", () =>
    fc.assert(
      fc.asyncProperty(aVendor, async (vendor) => {
        const { world } = fresh();

        await world.models.addKey(vendor, `  ${VENDOR_KEYS[vendor]}\n`);

        expect(stored(world).at(-1)).toEqual({ id: vendor, kind: "api-key", vendor, machine: null, port: null, api: null, label: VENDOR_NAMES[vendor], enabled: 1 });
        expect(world.vaultLog).toEqual([{ put: "provider", id: vendor, apiKey: VENDOR_KEYS[vendor] }]);
        expect(JSON.stringify(stored(world))).not.toContain(VENDOR_KEYS[vendor]);
      }),
      runs()
    ));

  it("leaves a provider the user turned off off when its key is saved again", () =>
    fc.assert(
      fc.asyncProperty(aVendor, async (vendor) => {
        const { world } = fresh();

        await world.models.addKey(vendor, VENDOR_KEYS[vendor]);
        await world.apply({ kind: "enable", id: vendor, enabled: 0 });
        await world.models.addKey(vendor, VENDOR_KEYS[vendor]);

        expect(stored(world).find((row) => row.id === vendor)?.enabled).toBe(0);
        expect(providerIds(world)).not.toContain(vendor);
      }),
      runs()
    ));
});

describe("removing a key", () => {
  it("removes only an api-key provider's key, refusing any other id by name", () =>
    fc.assert(
      fc.asyncProperty(fc.constantFrom("workers-ai", "anthropic", "nope"), async (id) => {
        const { world } = fresh();

        await world.models.addKey("anthropic", ANTHROPIC_KEY);
        const answer = await world.apply({ kind: "removeKey", id });

        if (id === "anthropic") {
          expect(answer).toEqual({});
          expect(world.keys.has("anthropic")).toBe(false);
          expect(stored(world).map((row) => row.id)).not.toContain("anthropic");
        } else {
          expect(answer).toEqual({ threw: words.noKeyToRemove(id) });
          expect(world.keys.has("anthropic")).toBe(true);
        }
      }),
      runs()
    ));
});

describe("choosing a model", () => {
  it("refuses when no provider is enabled", async () => {
    const { world } = fresh();

    await world.apply({ kind: "enable", id: "workers-ai", enabled: 0 });
    await world.apply({ kind: "reboot" });

    expect(await world.apply({ kind: "resolve", purpose: "main", images: false })).toEqual({ threw: words.noProvider });
    expect(await ask(world)).toEqual({ threw: words.noProvider });
  });

  it("lists keys in the order they were saved, then Workers AI", () =>
    fc.assert(
      fc.asyncProperty(fc.shuffledSubarray([...VENDORS], { minLength: 1 }), async (vendors) => {
        const { world } = fresh();

        for (const vendor of vendors) await world.models.addKey(vendor, VENDOR_KEYS[vendor]);

        expect(providerIds(world)).toEqual([...vendors, "workers-ai"]);
      }),
      runs()
    ));

  it("never offers a model more context than ky compacts at", () =>
    fc.assert(
      fc.asyncProperty(aChoice.filter((choice) => choice.provider !== "gone"), async (choice) => {
        const { world } = fresh();

        for (const vendor of VENDORS) await world.models.addKey(vendor, VENDOR_KEYS[vendor]);
        world.models.settings.set("main", choice);

        const { model } = world.models.resolve("main");
        const windows = world.models.registry.getProvider(model.provider)?.getModels().map((each) => each.contextWindow) ?? [];

        expect(windows.length).toBeGreaterThan(0);
        expect(Math.max(...windows)).toBeLessThanOrEqual(CONTEXT_WINDOW);
      }),
      runs()
    ));

  it("answers a failed call with the provider's own words", () =>
    fc.assert(
      fc.asyncProperty(fc.constantFrom("bad" as const, "unauthorized" as const, "limited" as const, "broken" as const), async (name) => {
        const { world } = fresh();
        const reply = REPLIES[name];

        world.reply = reply;

        expect(refusal(await ask(world))).toContain(reply.error);
        expect(refusal(await world.apply({ kind: "complete", purpose: "main" }))).toContain(reply.error);
      }),
      runs()
    ));
});

describe("time, read from the clock", () => {
  it("runs a provider that failed on a stand-in until a minute has passed on the clock, then goes back to it", () =>
    fc.assert(
      fc.asyncProperty(fc.integer({ min: 0, max: COOLDOWN_MS - 1 }), fc.integer({ min: 0, max: 600_000 }), async (within, after) => {
        const { world, time } = fresh();

        await world.models.addKey("anthropic", ANTHROPIC_KEY);
        world.models.settings.set("main", { provider: "workers-ai", modelId: "workers-ai/@cf/zai-org/glm-5.3-flash", thinkingLevel: "off" });
        world.down.add("workers-ai");
        await ask(world);
        world.down.delete("workers-ai");

        time.at += within;
        expect(await ask(world)).toMatchObject({ provider: "anthropic" });

        time.at = START + COOLDOWN_MS + after;
        expect(await ask(world)).toMatchObject({ provider: "workers-ai" });
      }),
      runs()
    ));

});

describe("stored rows", () => {
  it("skips a row it can't read and serves the rest, through a reboot", () =>
    fc.assert(
      fc.asyncProperty(
        fc.record({ kind: fc.constantFrom("ollama", "", "API-KEY"), enabled: fc.constantFrom<number | string>(1, "yes", "on") }),
        async ({ kind, enabled }) => {
          const { world } = fresh();

          await world.models.addKey("anthropic", ANTHROPIC_KEY);
          world.db.prepare("INSERT INTO ky_providers (id, kind, vendor, machine, port, api, label, enabled) VALUES ('odd', ?, 'openai', NULL, NULL, NULL, 'Odd', 1)").run(kind);
          world.db.prepare("INSERT INTO ky_providers (id, kind, vendor, machine, port, api, label, enabled) VALUES ('openai', 'api-key', 'openai', NULL, NULL, NULL, 'OpenAI', ?)").run(enabled);
          await world.apply({ kind: "reboot" });

          expect(providerIds(world)).toEqual(enabled === 1 ? ["anthropic", "openai", "workers-ai"] : ["anthropic", "workers-ai"]);
          expect(await ask(world)).toMatchObject({ provider: "anthropic" });
        }
      ),
      runs()
    ));

  it("writes nothing on a refresh that changes nothing", () =>
    fc.assert(
      fc.asyncProperty(
        fc.shuffledSubarray([...VENDORS]),
        async (vendors) => {
          const { world } = fresh();
          const writes = () => Number(world.db.prepare("SELECT total_changes() AS n").get()?.["n"]);

          for (const vendor of vendors) await world.models.addKey(vendor, VENDOR_KEYS[vendor]);
          await world.apply({ kind: "reboot" });
          await world.apply({ kind: "refresh" });
          const before = { rows: stored(world), writes: writes() };

          await world.apply({ kind: "refresh" });

          expect(stored(world)).toEqual(before.rows);
          expect(writes()).toBe(before.writes);
        }
      ),
      runs()
    ));
});

describe("ChatGPT subscription", () => {
  const chatgptRow = (world: World) => world.models.catalog().find((provider) => provider.id === "chatgpt");

  it("stays out until the user signs in, then runs main on GPT with the Vault's token, over SSE", async () => {
    const { world } = fresh();

    expect(providerIds(world)).toEqual(["workers-ai"]);
    expect(stored(world).map((row) => row["id"])).toEqual(["workers-ai"]);

    world.chatgpt = CHATGPT_TOKEN;
    await world.models.refresh();

    expect(providerIds(world)).toEqual(["chatgpt", "workers-ai"]);
    expect(chatgptRow(world)).toMatchObject({ kind: "chatgpt", name: "ChatGPT subscription", connected: true });
    expect(await ask(world)).toMatchObject({ provider: "chatgpt", model: "gpt-6.1-sol" });

    const call = world.calls.at(-1);

    expect(call?.url).toBe("https://chatgpt.com/backend-api/codex/responses");
    expect(call?.headers).toMatchObject({ authorization: `Bearer ${CHATGPT_TOKEN}`, "chatgpt-account-id": CHATGPT_ACCOUNT, accept: "text/event-stream" });
  });

  it("keeps its row after a sign-out, unused until the user signs in again", async () => {
    const { world } = fresh();

    world.chatgpt = CHATGPT_TOKEN;
    await world.models.refresh();
    world.chatgpt = null;
    await world.models.refresh();

    expect(chatgptRow(world)).toMatchObject({ connected: false, needs: "ChatGPT signed in, in Settings › Subscriptions" });
    expect(await ask(world)).toMatchObject({ provider: "workers-ai" });

    world.chatgpt = CHATGPT_TOKEN;
    await world.models.refresh();

    expect(await ask(world)).toMatchObject({ provider: "chatgpt" });
  });

  it("leaves main on a key the user added", async () => {
    const { world } = fresh();

    await world.models.addKey("anthropic", ANTHROPIC_KEY);
    world.chatgpt = CHATGPT_TOKEN;
    await world.models.refresh();

    expect(providerIds(world)).toEqual(["anthropic", "chatgpt", "workers-ai"]);
    expect(await ask(world)).toMatchObject({ provider: "anthropic" });
  });
});

describe("ChatGPT sign-in", () => {
  const refusals = {
    garbled: "ChatGPT sign-in failed: an answer ky can't read.",
    interval0: "ChatGPT sign-in failed: an answer ky can't read.",
    refused: "ChatGPT sign-in failed: 401 bad_client.",
    bare500: "ChatGPT sign-in failed: 500.",
    topCode: "ChatGPT sign-in failed: 429 rate_limited.",
    throws: "getaddrinfo ENOTFOUND auth.openai.com"
  } as const satisfies Record<Exclude<(typeof DEVICE_ANSWERS)[number], "ok">, string>;

  it("starts a device sign-in only from an answer it can read, refusing in B's words", () =>
    fc.assert(
      fc.asyncProperty(fc.constantFrom(...DEVICE_ANSWERS), async (answer) => {
        const { world } = fresh();
        const result = await world.apply({ kind: "device", answer });

        expect(result).toEqual(answer === "ok" ? DEVICE : { threw: refusals[answer] });
      }),
      runs()
    ));

  const polled = {
    ok: { ...LOGIN, refreshToken: "refresh-2" },
    pending403: "pending",
    pending404: "pending",
    forbidden: { threw: "ChatGPT sign-in failed: 403 denied." },
    noAccount: { threw: "ChatGPT sign-in failed: the tokens name no account or expiry." },
    badJwt: { threw: "ChatGPT sign-in failed: a token ky can't read." },
    tokenRefused: { threw: "ChatGPT sign-in failed: 400 invalid_grant." },
    throws: { threw: "socket hang up" }
  } as const satisfies Record<(typeof POLL_ANSWERS)[number], Json>;

  it("polls to pending, a login, or a refusal in B's words", () =>
    fc.assert(
      fc.asyncProperty(fc.constantFrom(...POLL_ANSWERS), async (answer) => {
        const { world } = fresh();

        expect(await world.apply({ kind: "poll", answer })).toEqual(polled[answer]);
      }),
      runs()
    ));

  const refreshed = {
    ok: { ...LOGIN, refreshToken: "refresh-2" },
    keeps: { ...LOGIN },
    invalidated: { threw: "ChatGPT refresh failed: 401 refresh_token_invalidated." },
    badJwt: { threw: "ChatGPT refresh failed: a token ky can't read." },
    noExp: { threw: "ChatGPT refresh failed: the tokens name no account or expiry." },
    garbled: { threw: "ChatGPT refresh failed: an answer ky can't read." }
  } as const satisfies Record<(typeof REFRESH_ANSWERS)[number], Json>;

  it("refreshes to a login that keeps what the answer leaves out, or refuses in B's words", () =>
    fc.assert(
      fc.asyncProperty(fc.constantFrom(...REFRESH_ANSWERS), async (answer) => {
        const { world } = fresh();

        expect(await world.apply({ kind: "refreshLogin", answer })).toEqual(refreshed[answer]);
      }),
      runs()
    ));
});

describe("failover invariants", () => {
  it("fails over in-flight on the very first provider failure instead of dropping the call", async () => {
    const { world } = fresh();

    await world.models.addKey("anthropic", ANTHROPIC_KEY);
    world.down.add("anthropic");

    const answer = await ask(world, "main");
    expect(answer).toMatchObject({ provider: "workers-ai" });
    expect(world.models.catalog().find((provider) => provider.id === "anthropic")?.failure).toBeDefined();
  });

  it("hops across N providers when the first k fail, visiting each at most once, and succeeds on the first healthy one", () =>
    fc.assert(
      fc.asyncProperty(fc.shuffledSubarray([...VENDORS], { minLength: 2, maxLength: 3 }), async (vendors) => {
        const { world } = fresh();

        for (const vendor of vendors) await world.models.addKey(vendor, VENDOR_KEYS[vendor]);
        world.calls.splice(0);

        // Take down every added vendor so failover must hop across all of them to reach Workers AI.
        for (const vendor of vendors) world.down.add(vendor);

        const answer = await ask(world, "main");
        expect(answer).toMatchObject({ provider: "workers-ai" });

        // Each failed provider plus the winning provider was tried at most once (no bouncing).
        const urls = world.calls.map((call) => call.url);
        expect(urls.length).toBeLessThanOrEqual(vendors.length + 1);
      }),
      runs()
    ));

  it("never selects a disconnected provider as a stand-in, skipping signed-out ChatGPT for connected Workers AI", async () => {
    const { world, time } = fresh();

    await world.models.addKey("anthropic", ANTHROPIC_KEY);
    world.chatgpt = CHATGPT_TOKEN;
    await world.models.refresh();
    // Sign out of ChatGPT: its row stays enabled in ky_providers, but connected() is false.
    world.chatgpt = null;
    time.at += 31_000;
    await world.models.refresh();

    world.down.add("anthropic");

    const answer = await ask(world, "main");
    expect(answer).toMatchObject({ provider: "workers-ai" });
  });

  it("fails over on raw registry.stream() calls as well as streamSimple()", async () => {
    const { world } = fresh();

    await world.models.addKey("anthropic", ANTHROPIC_KEY);
    world.down.add("anthropic");

    const { model } = world.models.resolve("main");

    const stream = world.models.registry.stream(model, {
      systemPrompt: "Be brief.",
      messages: [{ role: "user", content: "hello", timestamp: START }]
    });

    const result = await stream.result();

    expect(result.stopReason).not.toBe("error");
    expect(result.provider).toBe("workers-ai");
  });

  it("classifies provider-level errors (403, billing/credit 400s, bridge/stream errors) without tripping on prompt-specific 400s", () => {
    expect(isProviderFailure("403 Unable to load site")).toBe(true);
    expect(isProviderFailure("Your credit balance is too low to access the Anthropic API")).toBe(true);
    expect(isProviderFailure("Anthropic did not accept this request on your Claude plan and wants to charge it to usage credits")).toBe(true);
    expect(isProviderFailure("the Claude bridge ended early")).toBe(true);
    expect(isProviderFailure('{"type":"error","error":{"type":"api_error"}}')).toBe(true);
    expect(isProviderFailure("GoUsageLimitError: Monthly usage limit reached")).toBe(true);
    expect(isProviderFailure("fetch failed: ECONNRESET")).toBe(true);

    expect(isProviderFailure(undefined)).toBe(false);
    expect(isProviderFailure("400 Bad Request: no-title")).toBe(false);
    expect(isProviderFailure("invalid tool schema in request")).toBe(false);
  });
});
