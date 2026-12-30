import type { FetchFunction, ModelThinkingLevel } from "@earendil-works/pi-ai";
import type { Provider } from "@earendil-works/pi-ai/models";
import { anthropicProvider } from "@earendil-works/pi-ai/providers/anthropic";
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai";
import { opencodeGoProvider } from "@earendil-works/pi-ai/providers/opencode-go";
import { Breaker, type Now } from "../breaker";
import type { ProviderKey, ProviderRecord } from "../contract";
import type { Endpoint, Source } from "../endpoint";
import { withNewer } from "../newer";
import { type Offer, offered } from "../offer";
import { sending } from "../transport";

export type Vendor = {
  readonly id: string;
  readonly name: string;
  readonly provider: () => Provider;
  readonly offer: Offer;
  readonly thinkingLevel: ModelThinkingLevel;
  readonly session?: string;
  readonly subscription?: (key: string) => boolean;
};

/** pi-ai's provider, offering the newer models too. */
function current(provider: Provider): Provider {
  const models = withNewer(provider.getModels());

  return { ...provider, getModels: () => models, getAllModels: () => withNewer(provider.getAllModels?.() ?? models) };
}

export const VENDORS: readonly Vendor[] = [
  {
    id: "anthropic",
    name: "Anthropic",
    provider: () => current(anthropicProvider()),
    offer: { featured: ["claude-opus-5-6", "claude-sonnet-5-6", "claude-haiku-5-5", "claude-fable-5-2"], light: "claude-haiku-5-5" },
    thinkingLevel: "medium",
    subscription: (key) => key.includes("sk-ant-oat")
  },
  {
    id: "openai",
    name: "OpenAI",
    provider: () => current(openaiProvider()),
    offer: { featured: ["gpt-6.2-sol", "gpt-6.3-astra", "gpt-6.1-terra", "gpt-6-luna"], light: "gpt-6-luna" },
    thinkingLevel: "medium"
  },
  {
    id: "opencode-go",
    name: "OpenCode Go",
    provider: () => current(opencodeGoProvider()),
    offer: { featured: ["deepseek-v4.1-flash", "kimi-k3.1-pro", "glm-5.4", "qwen4-max"] },
    thinkingLevel: "high",
    session: "ky"
  }
];

export function apiKeyRecord(vendor: Vendor): ProviderRecord {
  return { id: vendor.id, kind: "api-key", vendor: vendor.id, machine: null, port: null, api: null, label: vendor.name, enabled: true };
}

export function apiKey(vendor: Vendor, fetch: FetchFunction, key: (providerId: string) => Promise<ProviderKey | null>, now: Now): Endpoint {
  const provider = vendor.provider();
  const { models, featured, light } = offered(provider.getModels(), vendor.offer);
  const breaker = new Breaker(vendor.name, now);
  const watched = breaker.watch(fetch);

  const keyed: Provider = {
    ...provider,
    auth: {
      apiKey: {
        name: `${vendor.name} API key`,
        resolve: async () => {
          const found = await key(vendor.id);

          return found ? { auth: found, source: "the Vault" } : undefined;
        }
      }
    }
  };

  return {
    provider: sending(keyed, (given) => ({ fetch: watched, sessionId: given?.sessionId ?? vendor.session })),
    kind: "api-key",
    name: vendor.name,
    needs: "an API key",
    models,
    featured,
    ...(light && { light }),
    thinkingLevel: vendor.thinkingLevel,
    breaker,
    connected: () => true
  };
}

/** The vendors the user pasted a key for: a record each, added and removed in Settings, never placed. */
export const apiKeys: Source = {
  kind: "api-key",
  priority: 1,
  start: ({ boundary, vault, now }) => ({
    place: () => [],
    build: (record) => {
      const vendor = VENDORS.find((each) => each.id === record.vendor);

      return vendor && apiKey(vendor, boundary.fetch, (id) => vault.auth(id), now);
    }
  })
};
