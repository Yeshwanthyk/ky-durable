import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { text } from "node:stream/consumers";
import { normalizeContext } from "@earendil-works/pi-ai/utils/transcript";
import * as Option from "effect/Option";
import { describe, expect, it } from "vitest";
import { openClaudeBridge } from "../../cli/runner/claude-bridge.ts";
import { openGuard, overage } from "../../cli/runner/claude-guard.ts";
import { billed, remoteClaudeApi } from "../../src/providers/claude/remote.ts";
import { CLAUDE_BILLING, CLAUDE_MODELS, type ClaudeLine, emptyAnswer } from "../../src/providers/claude/wire.ts";

const model = CLAUDE_MODELS.find((each) => each.id === "claude-haiku-4-5") ?? CLAUDE_MODELS[0]!;

function ndjson(lines: readonly ClaudeLine[]): Response {
  const body = `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`;

  return new Response(body, { status: 200, headers: { "content-type": "application/x-ndjson" } });
}

describe("Claude bridge guard", () => {
  it("detects overage rate_limit_event lines and ignores normal output", () => {
    expect(Option.isNone(overage('{"type":"assistant","message":{}}'))).toBe(true);
    expect(Option.isNone(overage('{"type":"rate_limit_event","rate_limit_info":{"isUsingOverage":false}}'))).toBe(true);

    const hit1 = overage('{"type":"rate_limit_event","rate_limit_info":{"isUsingOverage":true,"resetsAt":1700000000}}');

    expect(Option.isSome(hit1)).toBe(true);

    if (Option.isSome(hit1)) expect(hit1.value.resetsAt).toBe(1_700_000_000);

    const hit2 = overage('{"type":"rate_limit_event","rate_limit_info":{"overageInUse":true}}');

    expect(Option.isSome(hit2)).toBe(true);
  });

  it("persists a usage-limit hold to disk across restarts and ignores damaged or expired hold files", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "ky-guard-hold-"));
    const holdFile = path.join(dir, "state", "claude-holds.json");
    const token = "sk-ant-oat01-persisted-hold";

    try {
      const work = path.join(dir, "work-1", "cwd");
      await mkdir(work, { recursive: true });
      const resetsAt = Math.floor(Date.now() / 1000) + 600;
      const line = JSON.stringify({ type: "rate_limit_event", rate_limit_info: { isUsingOverage: true, resetsAt } });

      const first = openGuard(holdFile);

      const child = first.start({
        command: process.execPath,
        args: ["-e", `process.stdout.write(${JSON.stringify(`${line}\n`)}); setInterval(() => {}, 1000);`],
        cwd: work,
        env: { CLAUDE_CODE_OAUTH_TOKEN: token },
        signal: new AbortController().signal
      });

      await text(child.stdout);
      expect(first.charging(token)).toBe(true);

      // A brand new guard instance (as after restart) still holds the token, and the file never stores the raw token.
      const raw = await readFile(holdFile, "utf8");
      expect(raw).not.toContain(token);
      const restarted = openGuard(holdFile);
      expect(restarted.charging(token)).toBe(true);
      expect(restarted.charging("sk-ant-oat01-other")).toBe(false);

      // Damaged files are ignored without throwing.
      for (const bad of ["{not json", "[]", JSON.stringify({ bad: "string" })]) {
        await writeFile(holdFile, bad);
        expect(openGuard(holdFile).charging(token)).toBe(false);
      }

      // Expired holds are ignored.
      // SAFETY: saveHolds wrote it, a digest to an epoch each.
      const saved = JSON.parse(raw) as Record<string, number>;
      const expired = Object.fromEntries(Object.keys(saved).map((key) => [key, Date.now() - 1_000]));
      await writeFile(holdFile, JSON.stringify(expired));
      expect(openGuard(holdFile).charging(token)).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("remoteClaudeApi", () => {
  it("streams text and tool calls over NDJSON, ignoring alive heartbeats", async () => {
    let sentBody = "";

    const finalMessage = {
      ...emptyAnswer(model, "stop"),
      content: [
        { type: "text" as const, text: "Hello world" },
        { type: "toolCall" as const, id: "call_1", name: "lookup", arguments: { q: "ky" } }
      ]
    };

    const api = remoteClaudeApi(async (input, init) => {
      sentBody = await new Request(input, init).text();

      return ndjson([
        { type: "alive" },
        { type: "start" },
        { type: "text_start", contentIndex: 0 },
        { type: "text_delta", contentIndex: 0, delta: "Hello " },
        { type: "alive" },
        { type: "text_delta", contentIndex: 0, delta: "world" },
        { type: "text_end", contentIndex: 0, content: "Hello world" },
        { type: "toolcall_start", contentIndex: 1, id: "call_1", name: "lookup" },
        { type: "toolcall_delta", contentIndex: 1, delta: '{"q":"ky"}' },
        { type: "toolcall_end", contentIndex: 1, toolCall: { type: "toolCall", id: "call_1", name: "lookup", arguments: { q: "ky" } } },
        { type: "done", reason: "stop", message: finalMessage }
      ]);
    });

    const stream = api.streamSimple(model, normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: 1 }] }), { apiKey: "sk-ant-oat-test" });
    const events = [];

    for await (const event of stream) events.push(event.type);
    const result = await stream.result();

    expect(events).toEqual([
      "start",
      "text_start",
      "text_delta",
      "text_delta",
      "text_end",
      "toolcall_start",
      "toolcall_delta",
      "toolcall_end",
      "done"
    ]);
    expect(result.stopReason).toBe("stop");
    expect(result.content).toEqual(finalMessage.content);
    expect(JSON.parse(sentBody)).toMatchObject({ model: { id: model.id }, options: { apiKey: "sk-ant-oat-test" } });
  });

  it("rewrites usage-credit billing errors and handles non-200 responses", async () => {
    expect(billed("Third-party apps now draw from your extra usage.")).toContain(CLAUDE_BILLING);
    expect(billed("regular error")).toBe("regular error");

    const api = remoteClaudeApi(async () => new Response("bridge unavailable", { status: 503 }));
    const stream = api.streamSimple(model, normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: 1 }] }), { apiKey: "sk-ant-oat-test" });
    const result = await stream.result();

    expect(result.stopReason).toBe("error");
    expect(result.errorMessage).toBe("503 bridge unavailable");
  });

  it("aborts and terminates the spawned Claude CLI process when Stop aborts the fetch", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "ky-claude-abort-"));
    const executable = path.join(dir, "claude.mjs");
    const pidFile = path.join(dir, "claude.pid");

    await writeFile(
      executable,
      `import { writeFileSync } from "node:fs";
writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
process.stdin.resume();
setInterval(() => { process.stdout.write('{"type":"keep_alive"}\\n'); }, 50);
`
    );

    const bridge = openClaudeBridge({ executable }, 30_000);

    const server = createServer((req, res) => {
      void bridge.stream(req, res).catch(() => res.destroy());
    });

    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    // SAFETY: a server listening on a TCP port has an AddressInfo address.
    const { port } = server.address() as AddressInfo;

    const alive = (pid: number) => {
      try {
        return process.kill(pid, 0);
      } catch {
        return false;
      }
    };

    try {
      const stop = new AbortController();
      const api = remoteClaudeApi((_input, init) => fetch(`http://127.0.0.1:${port}/claude`, init));

      const stream = api.streamSimple(
        model,
        normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: 1 }] }),
        { apiKey: "sk-ant-oat01-abort-test", signal: stop.signal }
      );

      let pid = 0;

      await expect.poll(async () => {
        try {
          pid = Number(await readFile(pidFile, "utf8"));

          return pid > 0 && alive(pid);
        } catch {
          return false;
        }
      }).toBe(true);

      stop.abort();
      const result = await stream.result();

      expect(result.stopReason).toBe("aborted");
      await expect.poll(() => alive(pid), { timeout: 5_000 }).toBe(false);
    } finally {
      server.close();
      server.closeAllConnections();
      await bridge.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
