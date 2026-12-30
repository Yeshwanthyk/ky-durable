import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { Models } from "../providers/wiring";
import { CLAUDE_TOKEN_HERE, type KeyVault, type ModelsBoundary } from "../providers/contract";
import type { ModelChoice, Purpose } from "../settings/contract";
import { agent, inside, prompt } from "./drive";
import type { AiCall } from "../../test/fakes/ai";
import { ANTHROPIC_KEY, CHATGPT_ACCOUNT, CHATGPT_TOKEN, OPENAI_KEY } from "../../test/fakes/vendors";
import { BARE, GLM, GPT_OSS, KIMI, OPENCODE_KEY } from "./stack";

/**
 * Which model each purpose runs on, on ky's real composition: Workers AI
 * behind the fake AI binding on every object, and the api-key vendors behind
 * the fake fetch once a key is added. Each test gets a fresh object.
 */

const WORKERS_AI_URL = "https://workers-binding.ai/ai-gateway/gateways/default/compat/chat/completions";

/** A fresh object: a deploy with no key, or with OpenCode Go's key added. */
async function fresh(deploy: "bare" | "keyed"): Promise<string> {
  const name = `${deploy === "bare" ? BARE : ""}${crypto.randomUUID()}`;

  if (deploy === "keyed") {
    expect(await addKey(name, "opencode-go", OPENCODE_KEY)).toEqual({});
    // Forget the key's test call, so a test sees only its own.
    await inside(name, (instance) => instance.boundary.calls.splice(0));
  }

  return name;
}

function addKey(name: string, vendor: string, key: string): Promise<{ refused?: string }> {
  return inside(name, (instance) => instance.models.addKey(vendor, key));
}

function providers(name: string): Promise<string[]> {
  return inside(name, (instance) => instance.models.catalog().map((provider) => provider.id));
}

function resolve(name: string, purpose: Purpose): Promise<ModelChoice> {
  return inside(name, (instance) => instance.models.resolve(purpose).choice);
}

/** Store a purpose's choice; the stored choice, or why it was refused. */
function set(name: string, purpose: Purpose, choice: ModelChoice): Promise<ModelChoice | string> {
  return inside(name, (instance) => {
    try {
      return instance.models.settings.set(purpose, choice);
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  });
}

function calls(name: string): Promise<AiCall[]> {
  return inside(name, (instance) => [...instance.boundary.calls]);
}

function title(name: string, text: string): Promise<string | null> {
  return inside(name, (instance) => instance.titler.title(text));
}

function imageSupport(name: string, purpose: Purpose): Promise<string | null> {
  return inside(name, (instance) => instance.models.imageSupport(purpose));
}

describe("which model each purpose uses", () => {
  it("runs everything on Workers AI on a deploy with no secrets", async () => {
    const name = await fresh("bare");

    // GLM takes no thinking level; it thinks on its own.
    expect(await resolve(name, "main")).toEqual({ provider: "workers-ai", modelId: GLM, thinkingLevel: "off" });
    expect(await resolve(name, "worker")).toEqual({ provider: "workers-ai", modelId: GLM, thinkingLevel: "off" });
    expect(await resolve(name, "background")).toEqual({ provider: "workers-ai", modelId: GLM, thinkingLevel: "off" });
    // No other provider, so the fallback is Workers AI's next model.
    expect(await resolve(name, "fallback")).toEqual({ provider: "workers-ai", modelId: KIMI, thinkingLevel: "high" });

    const catalog = await inside(name, (instance) =>
      instance.models.catalog().map(({ id, connected, models }) => ({ id, connected, models: models.map((model) => model.modelId) }))
    );

    expect(catalog).toEqual([{ id: "workers-ai", connected: true, models: [GLM, KIMI, GPT_OSS] }]);
  });

  it("puts the main agent on OpenCode Go once its key is added, with Workers AI as the fallback", async () => {
    const name = await fresh("keyed");

    expect(await resolve(name, "main")).toEqual({ provider: "opencode-go", modelId: "deepseek-v4.1-flash", thinkingLevel: "high" });
    expect(await resolve(name, "fallback")).toEqual({ provider: "workers-ai", modelId: GLM, thinkingLevel: "off" });
  });

  it("puts the background on main's model while the Workers AI record is disabled, and runs nothing with no provider", async () => {
    const keyed = await fresh("keyed");
    const bare = await fresh("bare");

    const disabled = (name: string) =>
      inside(name, (instance, state) => {
        state.storage.sql.exec("UPDATE ky_providers SET enabled = 0 WHERE id = 'workers-ai'");
        const models = new Models(state.storage, instance.boundary, env.Vault.getByName("owner"));
        const { purposes } = models.view();

        try {
          return { background: models.resolve("background").choice, purposes };
        } catch (error) {
          return { background: error instanceof Error ? error.message : String(error), purposes };
        }
      });

    expect(await disabled(keyed)).toMatchObject({
      background: { provider: "opencode-go", modelId: "deepseek-v4.1-flash" },
      purposes: { background: { provider: "opencode-go" } }
    });
    // Settings still opens, with no purpose to show.
    expect(await disabled(bare)).toEqual({ background: "No model provider is enabled.", purposes: {} });
  });

  it("puts a recorded provider back as its source places it on boot, keeping the user's switch", async () => {
    const name = await fresh("bare");

    const reboot = () =>
      inside(name, (instance, state) => {
        state.storage.sql.exec("UPDATE ky_providers SET vendor = 'moved', enabled = 0 WHERE id = 'workers-ai'");
        new Models(state.storage, instance.boundary, env.Vault.getByName("owner"));

        return state.storage.sql
          .exec<{ vendor: string | null; enabled: number }>("SELECT vendor, enabled FROM ky_providers WHERE id = 'workers-ai'")
          .one();
      });

    const { vendor, enabled } = await reboot();

    expect(vendor).toBeNull();
    expect(enabled).toBe(0);
  });

  it("stores a purpose's choice at a level its model has, and refuses a provider ky doesn't have", async () => {
    const name = await fresh("bare");

    expect(await set(name, "worker", { provider: "workers-ai", modelId: GPT_OSS, thinkingLevel: "xhigh" })).toEqual({
      provider: "workers-ai",
      modelId: GPT_OSS,
      thinkingLevel: "high"
    });
    expect(await resolve(name, "worker")).toMatchObject({ modelId: GPT_OSS });
    expect(await set(name, "main", { provider: "opencode-go", modelId: "deepseek-v4.1-flash", thinkingLevel: "high" })).toBe(
      "opencode-go/deepseek-v4.1-flash is not available."
    );
  });
});

describe("a turn", () => {
  it("chats and calls tools on Workers AI through the AI binding, with no key of the user's", async () => {
    const name = await fresh("bare");

    expect((await prompt(name, "multiply 4")).text).toBe("tool said: 12");

    const sent = await calls(name);
    expect(sent.map(({ url, model }) => ({ url, model }))).toEqual([
      { url: WORKERS_AI_URL, model: GLM },
      { url: WORKERS_AI_URL, model: GLM }
    ]);
    // The gateway's placeholder, and no Authorization it would take as a key of the caller's.
    expect(sent[0]!.headers).toMatchObject({ "cf-aig-authorization": "Bearer cloudflare-gateway-binding" });
    expect(sent[0]!.headers.authorization).toBeUndefined();
  });

  it("runs on OpenCode Go with the key added for it", async () => {
    const name = await fresh("keyed");

    expect((await prompt(name, "hello")).text).toBe("echo: hello");

    const [sent] = await calls(name);
    expect(sent).toMatchObject({ url: "https://opencode.ai/inference/go/openai/v1/chat/completions", model: "deepseek-v4.1-flash" });
    expect(sent!.headers.authorization).toBe(`Bearer ${OPENCODE_KEY}`);
  });

  it("runs a stand-in at its own level when the call thinks, and at its lowest when the call doesn't", async () => {
    const name = await fresh("keyed");
    await set(name, "fallback", { provider: "opencode-go", modelId: "deepseek-v4.1-flash", thinkingLevel: "max" });

    const sent = async (thinkingLevel: "off" | "high") => {
      await agent(name).provider("workers-ai", true);
      // Kimi, unlike Claude, can stop thinking.
      await set(name, "main", { provider: "workers-ai", modelId: KIMI, thinkingLevel });
      await inside(name, (instance) => instance.applyMain());
      await agent(name).provider("workers-ai", false);
      const before = (await calls(name)).length;
      await prompt(name, "hello");

      // Workers AI refuses Kimi's call; the last is the stand-in's.
      const { model, reasoning } = (await calls(name)).slice(before).at(-1)!;

      return { model, reasoning };
    };

    // DeepSeek can't stop thinking, so a call asking for none runs at its lowest level.
    expect(await sent("off")).toEqual({ model: "deepseek-v4.1-flash", reasoning: "low" });
    expect(await sent("high")).toEqual({ model: "deepseek-v4.1-flash", reasoning: "max" });
  });

  it("stands in for a provider whose breaker opened, on another provider, and Settings shows why it opened", async () => {
    const name = await fresh("keyed");
    await set(name, "main", { provider: "workers-ai", modelId: GLM, thinkingLevel: "high" });
    await inside(name, (instance) => instance.applyMain());
    await agent(name).provider("workers-ai", false);

    // Workers AI answers 429, which opens its breaker; from then on calls run on OpenCode Go.
    await prompt(name, "first");
    expect((await prompt(name, "second")).text).toBe("echo: second");

    const sent = await calls(name);
    expect(sent[0]).toMatchObject({ model: GLM });
    expect(sent.at(-1)).toMatchObject({ model: "deepseek-v4.1-flash" });

    const shown = await inside(name, (instance) => instance.models.catalog());
    expect(shown.find((provider) => provider.id === "workers-ai")).toMatchObject({ failure: "answered 429" });
    expect(shown.find((provider) => provider.id === "opencode-go")).not.toHaveProperty("failure");
  });

  it("ends a turn whose providers are all down, without bouncing between their stand-ins", async () => {
    const name = await fresh("keyed");
    await set(name, "main", { provider: "workers-ai", modelId: GLM, thinkingLevel: "off" });
    await inside(name, (instance) => instance.applyMain());
    await agent(name).provider("workers-ai", false);
    await agent(name).provider("opencode-go", false);

    // Workers AI's 429 opens its breaker, then OpenCode Go stands in and its 402 opens its own.
    expect(await prompt(name, "first")).toMatchObject({ status: "unanswered" });
    expect((await calls(name)).map(({ model }) => model)).toEqual([GLM, "deepseek-v4.1-flash"]);

    // With no provider healthy, each call goes to Workers AI itself and fails there, until pi's retries run out.
    expect(await prompt(name, "second")).toMatchObject({ status: "unanswered" });
    const later = (await calls(name)).slice(2).map(({ model }) => model);
    expect(later.length).toBeGreaterThan(0);
    expect(new Set(later)).toEqual(new Set([GLM]));
    // pi retries a 429 five times from 1s (server.ts), about 31s in all.
  }, 60_000);
});

describe("an API key added in Settings", () => {
  it("makes Anthropic's models selectable once a test call takes it, featuring three, and moves main to Claude", async () => {
    const name = await fresh("bare");

    expect(await addKey(name, "anthropic", ` ${ANTHROPIC_KEY}\n`)).toEqual({});
    // The test call ran on the light model, with the key trimmed.
    const [test] = await calls(name);
    expect(test).toMatchObject({ url: expect.stringMatching(/^https:\/\/api\.anthropic\.com\/v1\/messages/), model: "claude-haiku-5-5" });
    expect(test!.headers["x-api-key"]).toBe(ANTHROPIC_KEY);

    const catalog = await inside(name, (instance) => instance.models.view());

    const featured = catalog.providers.map(({ id, kind, models }) => ({
      id,
      kind,
      models: models.flatMap((model) => (model.featured ? [model.modelId] : []))
    }));

    expect(featured).toEqual([
      { id: "anthropic", kind: "api-key", models: ["claude-opus-5-6", "claude-sonnet-5-6", "claude-haiku-5-5", "claude-fable-5-2"] },
      { id: "workers-ai", kind: "workers-ai", models: [GLM, KIMI, GPT_OSS] }
    ]);
    // The rest of pi-ai's Anthropic catalog follows, without dated snapshots; Workers AI offers only what was probed.
    const [anthropic, workers] = catalog.providers;
    expect(anthropic!.models.map((model) => model.modelId)).toEqual(expect.arrayContaining(["claude-sonnet-4-6", "claude-haiku-5-5"]));
    expect(anthropic!.models.map((model) => model.modelId)).not.toContain("claude-haiku-4-5-20251001");
    expect(workers!.models.map((model) => model.modelId)).toEqual([GLM, KIMI, GPT_OSS]);
    expect(catalog.vendors.map((vendor) => vendor.id)).toEqual(["openai", "opencode-go"]);
    expect(await resolve(name, "main")).toEqual({ provider: "anthropic", modelId: "claude-opus-5-6", thinkingLevel: "medium" });

    // Each request reads the key from the Vault.
    expect(await env.Vault.getByName("owner").auth("anthropic")).toEqual({ apiKey: ANTHROPIC_KEY });
    await inside(name, (instance) => instance.applyMain());
    expect((await prompt(name, "hello")).text).toBe("echo: hello");
    const sent = (await calls(name)).at(-1);
    expect(sent).toMatchObject({ model: "claude-opus-5-6" });
    expect(sent!.headers["x-api-key"]).toBe(ANTHROPIC_KEY);

    // A model behind "Show all" can be chosen, and runs.
    expect(await set(name, "main", { provider: "anthropic", modelId: "claude-sonnet-4-6", thinkingLevel: "medium" })).toMatchObject({
      modelId: "claude-sonnet-4-6"
    });
    await inside(name, (instance) => instance.applyMain());
    expect((await prompt(name, "again")).text).toBe("echo: again");
    expect((await calls(name)).at(-1)).toMatchObject({ model: "claude-sonnet-4-6" });
  });

  it("makes OpenAI's models selectable, and runs a turn on them", async () => {
    const name = await fresh("bare");

    expect(await addKey(name, "openai", OPENAI_KEY)).toEqual({});
    expect(await resolve(name, "main")).toEqual({ provider: "openai", modelId: "gpt-6.2-sol", thinkingLevel: "medium" });
    expect(await set(name, "worker", { provider: "openai", modelId: "gpt-6-luna", thinkingLevel: "low" })).toMatchObject({
      modelId: "gpt-6-luna"
    });

    await inside(name, (instance) => instance.applyMain());
    expect((await prompt(name, "hello")).text).toBe("echo: hello");
    const sent = (await calls(name)).at(-1);
    expect(sent).toMatchObject({ url: "https://api.openai.com/v1/responses", model: "gpt-6.2-sol", reasoning: "medium" });
    expect(sent!.headers.authorization).toBe(`Bearer ${OPENAI_KEY}`);
  });

  it("refuses a key the vendor refuses, or a Claude subscription token, and saves neither", async () => {
    const name = await fresh("bare");

    expect(await addKey(name, "openai", "sk-proj-wrong")).toEqual({ refused: expect.stringMatching(/^OpenAI refused the key: OpenAI API error \(401\)/) });
    expect(await addKey(name, "anthropic", "sk-ant-oat01-token")).toEqual({
      refused: CLAUDE_TOKEN_HERE
    });
    expect(await addKey(name, "anthropic", "  ")).toEqual({ refused: "Paste your Anthropic API key." });
    expect(await addKey(name, "mistral", "key")).toEqual({ refused: 'ky has no vendor "mistral".' });

    // Only the wrong OpenAI key was sent; the token never left.
    expect((await calls(name)).map(({ model }) => model)).toEqual(["gpt-6-luna"]);
    expect(await providers(name)).toEqual(["workers-ai"]);
  });

  it("falls back to the next healthy provider when its key is removed", async () => {
    const name = await fresh("keyed");
    expect(await addKey(name, "anthropic", ANTHROPIC_KEY)).toEqual({});
    await set(name, "main", { provider: "anthropic", modelId: "claude-sonnet-5-5", thinkingLevel: "high" });

    await inside(name, (instance) => instance.models.removeKey("anthropic"));

    expect(await providers(name)).toEqual(["opencode-go", "workers-ai"]);
    expect(await resolve(name, "main")).toMatchObject({ provider: "opencode-go", modelId: "deepseek-v4.1-flash" });
    expect(await env.Vault.getByName("owner").auth("anthropic")).toBeNull();
    expect(await inside(name, (instance) => instance.models.removeKey("workers-ai").catch((error: Error) => error.message))).toBe(
      "workers-ai has no API key to remove."
    );
  });
});

describe("a ChatGPT sign-in", () => {
  /** A Vault signed in to ChatGPT and holding no keys, so the test leaves the shared "owner" Vault alone. */
  const signedIn: KeyVault = {
    auth: async () => null,
    put: async () => {},
    remove: async () => {},
    chatgptToken: async () => ({ accessToken: CHATGPT_TOKEN }),
    claudeToken: async () => null
  };

  it("runs main on GPT at ChatGPT's Codex backend, with the sign-in's token and account", async () => {
    const name = await fresh("bare");

    const { choice, answer, sent } = await inside(name, async (instance, state) => {
      const models = new Models(state.storage, instance.boundary, signedIn);

      await models.refresh();
      instance.boundary.calls.splice(0);
      const answer = await models.complete("main", "Answer briefly.", "hello");

      return { choice: models.resolve("main").choice, answer, sent: [...instance.boundary.calls] };
    });

    expect(choice).toMatchObject({ provider: "chatgpt", modelId: "gpt-6.2-sol" });
    expect(answer).toBe("echo: hello");
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ url: "https://chatgpt.com/backend-api/codex/responses", model: "gpt-6.2-sol" });
    expect(sent[0]!.headers).toMatchObject({ authorization: `Bearer ${CHATGPT_TOKEN}`, "chatgpt-account-id": CHATGPT_ACCOUNT });
  });

  /** chatgpt.com's page for a request it turns away, as squarey's Worker got it. */
  const turnedAway = () =>
    new Response("<html><body>Unable to load site [IP:2a06:98c0:3600::103]</body></html>", { status: 403, headers: { "content-type": "text/html" } });

  const askedThrough = async (cloud: (sent: () => Promise<Response>) => Promise<Response>) => {
    const name = await fresh("bare");

    return inside(name, async (instance, state) => {
      const worker = { tries: 0 };
      const cloudSent: string[] = [];

      const models = new Models(state.storage, {
        ...instance.boundary,
        fetch: async (input, init) => (new Request(input).url.startsWith("https://chatgpt.com/") ? (worker.tries++, turnedAway()) : instance.boundary.fetch(input, init)),
        chatgptCloud: (input, init) => {
          cloudSent.push(new Request(input).url);

          return cloud(() => instance.boundary.fetch(input, init));
        }
      }, signedIn);

      await models.refresh();
      const answer = await models.complete("main", "Answer briefly.", "hello").catch((error: Error) => `failed: ${error.message}`);

      return { answer, workerTries: worker.tries, cloudSent };
    });
  };

  it("sends a request chatgpt.com turned the Worker away from again through the cloud machine", async () => {
    const { answer, workerTries, cloudSent } = await askedThrough((sent) => sent());

    expect(answer).toBe("echo: hello");
    expect(workerTries).toBe(1);
    expect(cloudSent).toEqual(["https://chatgpt.com/backend-api/codex/responses"]);
  });

  it("keeps ChatGPT's own refusal when the cloud machine can't send it either and no other provider is enabled", async () => {
    const name = await fresh("bare");

    const { answer, cloudSent } = await inside(name, async (instance, state) => {
      state.storage.sql.exec("UPDATE ky_providers SET enabled = 0 WHERE id = 'workers-ai'");
      const cloudSent: string[] = [];

      const models = new Models(state.storage, {
        ...instance.boundary,
        fetch: async (input, init) => (new Request(input).url.startsWith("https://chatgpt.com/") ? turnedAway() : instance.boundary.fetch(input, init)),
        chatgptCloud: async (input) => {
          cloudSent.push(new Request(input).url);
          throw new Error("The sandbox cloud is deleted");
        }
      }, signedIn);

      await models.refresh();
      const answer = await models.complete("main", "Answer briefly.", "hello").catch((error: Error) => `failed: ${error.message}`);

      return { answer, cloudSent };
    });

    expect(answer).toContain("failed:");
    expect(answer).toContain("Unable to load site");
    expect(cloudSent).toHaveLength(1);
  });

  it("fails over to Workers AI when ChatGPT turns the Worker away and the cloud machine can't send it either", async () => {
    const { answer, cloudSent } = await askedThrough(async () => {
      throw new Error("The sandbox cloud is deleted");
    });

    expect(answer).toBe("echo: hello");
    expect(cloudSent).toHaveLength(1);
  });
});

describe("a Claude subscription", () => {
  const CLAUDE_TOKEN = "sk-ant-oat01-test-token";

  const subscribed: KeyVault = {
    auth: async () => null,
    put: async () => {},
    remove: async () => {},
    chatgptToken: async () => null,
    claudeToken: async () => ({ oauthToken: CLAUDE_TOKEN })
  };

  it("runs main on Claude through the cloud machine when a setup token is saved, and hides it without a cloud machine", async () => {
    const name = await fresh("bare");
    let capturedBody = "";

    const claudeCloud: ModelsBoundary["claudeCloud"] = async (input, init) => {
      capturedBody = await new Request(input, init).text();
      // SAFETY: remoteClaudeApi always sends a JSON object with `{ model: { id } }`.
      const { model } = JSON.parse(capturedBody) as { model: { id: string } };

      const message = {
        role: "assistant",
        content: [{ type: "text", text: "hello from claude container" }],
        api: "claude-code",
        provider: "claude",
        model: model.id,
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: "stop",
        timestamp: Date.now()
      };

      const body = [
        JSON.stringify({ type: "start" }),
        JSON.stringify({ type: "text_start", contentIndex: 0 }),
        JSON.stringify({ type: "text_delta", contentIndex: 0, delta: "hello from claude container" }),
        JSON.stringify({ type: "text_end", contentIndex: 0, content: "hello from claude container" }),
        JSON.stringify({ type: "done", reason: "stop", message })
      ].join("\n");

      return new Response(`${body}\n`, { status: 200, headers: { "content-type": "application/x-ndjson" } });
    };

    const { withoutCloud, withCloud } = await inside(name, async (instance, state) => {
      const noCloud = new Models(state.storage, { ...instance.boundary, claudeCloud: undefined }, subscribed);

      await noCloud.refresh();
      const withoutCloud = noCloud.catalog().map((provider) => provider.id);

      const models = new Models(state.storage, { ...instance.boundary, claudeCloud }, subscribed);

      await models.refresh();
      const { choice } = models.resolve("main");
      const answer = await models.complete("main", "be brief", "say hi");

      return { withoutCloud, withCloud: { choice, answer } };
    });

    expect(withoutCloud).not.toContain("claude");
    expect(withCloud.choice.provider).toBe("claude");
    expect(withCloud.answer).toBe("hello from claude container");
    expect(JSON.parse(capturedBody)).toMatchObject({ options: { apiKey: CLAUDE_TOKEN } });
  });
});

describe("thinking on Workers AI", () => {
  it("offers each model the levels its endpoint honours", async () => {
    const name = await fresh("bare");

    const levels = await inside(name, (instance) =>
      instance.models.catalog()[0]!.models.map(({ modelId, levels }) => ({ modelId, levels }))
    );

    expect(levels).toEqual([
      { modelId: GLM, levels: ["off"] },
      { modelId: KIMI, levels: ["off", "high"] },
      { modelId: GPT_OSS, levels: ["low", "medium", "high"] }
    ]);
  });

  it("sends each model's level as reasoning_effort, and none for GLM", async () => {
    const name = await fresh("bare");

    const sentFor = async (purpose: Purpose, choice: ModelChoice) => {
      await set(name, purpose, choice);
      await inside(name, (instance) => instance.applyMain());
      const before = (await calls(name)).length;
      await (purpose === "main" ? prompt(name, "hello") : title(name, "Plan a trip"));

      return (await calls(name)).slice(before).map(({ reasoning }) => reasoning);
    };

    expect(await sentFor("main", { provider: "workers-ai", modelId: GLM, thinkingLevel: "high" })).toEqual([null]);
    expect(await sentFor("main", { provider: "workers-ai", modelId: KIMI, thinkingLevel: "high" })).toEqual(["high"]);
    expect(await sentFor("background", { provider: "workers-ai", modelId: KIMI, thinkingLevel: "off" })).toEqual(["none"]);
    // GPT OSS can't stop thinking, so off is stored as its lowest level.
    expect(await sentFor("background", { provider: "workers-ai", modelId: GPT_OSS, thinkingLevel: "off" })).toEqual(["low"]);
  });
});

describe("naming chats and tasks on the background purpose", () => {
  it("asks Workers AI even while main runs on another provider, and keeps the bare title", async () => {
    const name = await fresh("keyed");

    expect(await title(name, "Plan a trip to Lisbon")).toBe("Named: Plan a trip to Lisbon");
    expect((await calls(name)).map(({ model, system }) => ({ model, named: system.startsWith("You name things") }))).toEqual([
      { model: GLM, named: true }
    ]);
  });

  it("stands in for Workers AI on the cheapest healthy provider's light model, never on Claude's main one", async () => {
    const claude = await fresh("bare");
    const both = await fresh("bare");

    for (const name of [claude, both]) {
      expect(await addKey(name, "anthropic", ANTHROPIC_KEY)).toEqual({});
    }

    // Keys rank in the order they were saved, so OpenCode Go, saved last, is the cheapest.
    expect(await addKey(both, "opencode-go", OPENCODE_KEY)).toEqual({});

    for (const name of [claude, both]) {
      await agent(name).provider("workers-ai", false);
      // The 429 opens Workers AI's breaker and fails over in-flight, so even the first title succeeds.
      expect(await title(name, "first")).toBe("Named: first");
    }

    expect(await title(claude, "Plan a trip")).toBe("Named: Plan a trip");
    expect((await calls(claude)).at(-1)).toMatchObject({ model: "claude-haiku-5-5" });
    expect(await title(both, "Plan a trip")).toBe("Named: Plan a trip");
    expect((await calls(both)).at(-1)).toMatchObject({ model: "deepseek-v4.1-flash" });
  });

  it("gives up quietly when the model fails or there is nothing to name", async () => {
    const name = await fresh("bare");

    // The fake AI script refuses "no-title" with a 400.
    expect(await title(name, "no-title")).toBeNull();
    expect(await title(name, "   ")).toBeNull();
  });

  it("trims a long title to fit", async () => {
    const name = await fresh("bare");
    const named = await title(name, "a".repeat(80));

    expect(named).toHaveLength(60);
    expect(named).toMatch(/^Named: a+…$/);
  });
});

describe("whether a purpose's model reads images", () => {
  it("checks the model the purpose runs on", async () => {
    const name = await fresh("bare");

    expect(await imageSupport(name, "main")).toBeNull();
    await set(name, "worker", { provider: "workers-ai", modelId: GPT_OSS, thinkingLevel: "off" });
    expect(await imageSupport(name, "worker")).toMatch(/^GPT OSS 120B can't read images/);
  });

  it("checks the fallback's model while the purpose's provider is down", async () => {
    const name = await fresh("keyed");
    expect(await set(name, "fallback", { provider: "workers-ai", modelId: GPT_OSS, thinkingLevel: "off" })).toMatchObject({
      modelId: GPT_OSS
    });
    // DeepSeek reads images.
    expect(await imageSupport(name, "main")).toBeNull();

    // OpenCode Go's 402 opens its breaker.
    await agent(name).provider("opencode-go", false);
    await prompt(name, "first");
    expect(await imageSupport(name, "main")).toMatch(/^GPT OSS 120B can't read images/);
  });
});
