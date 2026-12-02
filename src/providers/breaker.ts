import type { FetchFunction } from "@earendil-works/pi-ai";

const COOLDOWN_MS = 60_000;

function trips(status: number): boolean {
  return status === 401 || status === 402 || status === 403 || status === 429 || status >= 500;
}

const PROVIDER_FAILURE = new RegExp(
  [
    // HTTP status codes and auth / access / account refusals.
    "(?<![a-z0-9])(?:401|402|403|429|500|501|502|503|504|520|524|525)(?![a-z0-9])",
    "unauthorized",
    "invalid.?api.?key",
    "authentication",
    "no api key",
    "api key.*not found",
    "token.*expired",
    "refresh_token",
    "unable to load site",
    // Quota, credit, billing, and subscription limits (some vendors send these as HTTP 400 or over a 200 stream).
    "insufficient_quota",
    "quota exceeded",
    "out of budget",
    "credit balance",
    "billing",
    "usage credits",
    "extra usage",
    "GoUsageLimitError",
    "FreeUsageLimitError",
    "Monthly usage limit",
    "available balance",
    "usage_limit_exceeded",
    '"code"\\s*:\\s*"?1308(?![0-9])',
    // Rate limits, overload, and upstream / server errors.
    "rate.?limit",
    "too many requests",
    "rate increased too quickly",
    "overloaded",
    "server_busy",
    "servers are currently busy",
    "high demand",
    "at capacity",
    "admission ceiling",
    "temporarily.?unavailable",
    "server.?error",
    "internal.?error",
    "provider.?returned.?(?:an.?)?error",
    '"type"\\s*:\\s*"api_error"',
    "unable to forward upstream",
    "upstream.?request.?failed",
    "upstream_stream_read_error",
    // Transport, network, timeout, and cloud bridge failures.
    "fetch failed",
    "network.?error",
    "connection.?(?:error|refused|lost|closed|reset)",
    "other side closed",
    "socket",
    "(?<![a-z0-9_])(?:ECONNRESET|ECONNABORTED|ECONNREFUSED|ETIMEDOUT|EPIPE|ENOTFOUND|EAI_AGAIN)(?![a-z0-9_])",
    "timed? out",
    "timeout",
    "stream was interrupted",
    "http/?2 stream failed",
    "the claude (?:bridge|container)",
    "no cloud machine",
    "no provider can run"
  ].join("|"),
  "i"
);

/** Whether a model error message indicates a provider-level failure (eligible to trip the breaker and fail over) rather than a prompt-specific 400. */
export function isProviderFailure(message: string | undefined): boolean {
  return message !== undefined && PROVIDER_FAILURE.test(message);
}

export type Now = () => number;

export class Breaker {
  readonly #name: string;
  readonly #now: Now;
  #openUntil = 0;
  #failure: string | undefined;

  constructor(name: string, now: Now) {
    this.#name = name;
    this.#now = now;
  }

  closed(): boolean {
    return this.#now() >= this.#openUntil;
  }

  failure(): string | undefined {
    return this.#failure;
  }

  /** Open the breaker directly when a provider fails outside HTTP status checks (e.g. a 200 stream error or missing auth). */
  trip(why: string): void {
    this.#open(why);
  }

  watch(fetch: FetchFunction): FetchFunction {
    return async (input, init) => {
      let response: Response;

      try {
        response = await fetch(input, init);
      } catch (error) {
        if (!init?.signal?.aborted) this.#open(error instanceof Error ? error.message : String(error));
        throw error;
      }

      if (trips(response.status)) this.#open(`answered ${response.status}`);
      else if (response.ok) {
        this.#openUntil = 0;
        this.#failure = undefined;
      }

      return response;
    };
  }

  #open(why: string): void {
    if (this.closed()) console.warn(`${this.#name} ${why}; its calls run on a stand-in for a while.`);
    this.#openUntil = this.#now() + COOLDOWN_MS;
    this.#failure = why;
  }
}
