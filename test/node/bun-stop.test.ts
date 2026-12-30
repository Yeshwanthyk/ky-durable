import { execFileSync, spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CLAUDE_MODELS } from "../../src/providers/claude/wire.ts";

/**
 * Stop, in the runtime the cloud machine runs: ky compiled with Bun. Bun before 1.4 never said that a request's
 * caller had left, so a stopped answer ran on, and the same tests under Node passed.
 */

const wanted = (await readFile(path.join(import.meta.dirname, "../../.bun-version"), "utf8")).trim();

const found = () => {
  try {
    return execFileSync("bun", ["--version"], { encoding: "utf8" }).trim();
  } catch {
    return "0";
  }
};

const old = found().localeCompare(wanted, "en", { numeric: true }) < 0;

describe.skipIf(old)(`Stop under Bun ${wanted}`, () => {
  it("ends the Claude CLI and the request to ChatGPT", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "ky-bun-stop-"));
    const executable = path.join(dir, "claude.mjs");
    const pidFile = path.join(dir, "pid");
    await writeFile(executable, `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(pidFile)}, String(process.pid));\nsetInterval(() => {}, 1000);\n`);

    const server = spawn("bun", [path.join(import.meta.dirname, "bun-stop-server.ts"), executable], { stdio: ["ignore", "pipe", "inherit"] });
    let said = "";
    server.stdout.on("data", (chunk) => (said += String(chunk)));

    const alive = (pid: number) => {
      try {
        return process.kill(pid, 0);
      } catch {
        return false;
      }
    };

    try {
      await expect.poll(() => said, { timeout: 10_000 }).toMatch(/port \d+/);
      const url = `http://127.0.0.1:${/port (\d+)/.exec(said)?.[1]}`;
      const stop = new AbortController();
      const body = JSON.stringify({ model: { id: CLAUDE_MODELS[0]?.id }, context: { messages: [{ role: "user", content: "hi", timestamp: 1 }] }, options: { apiKey: "sk-ant-oat01-fake" } });
      const claude = fetch(`${url}/claude`, { method: "POST", body, signal: stop.signal }).then((answer) => answer.text()).catch(() => undefined);
      const chatgpt = await fetch(`${url}/chatgpt`, { method: "POST", body: "{}", signal: stop.signal });
      expect(chatgpt.status).toBe(200);
      const pid = async () => Number(await readFile(pidFile, "utf8").catch(() => 0));
      await expect.poll(pid, { timeout: 10_000 }).toBeGreaterThan(0);
      const cli = await pid();

      stop.abort();
      await claude;
      await expect.poll(() => said, { timeout: 5_000 }).toContain("chatgpt cancelled");
      await expect.poll(() => alive(cli), { timeout: 10_000 }).toBe(false);
    } finally {
      server.kill();
      await rm(dir, { recursive: true, force: true });
    }
  }, 30_000);
});
