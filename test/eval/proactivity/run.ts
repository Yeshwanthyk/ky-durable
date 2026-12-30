import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import type { Tool } from "@earendil-works/pi-ai";
import Type, { type Static } from "typebox";
import { parseAs } from "../../../src/core/decode.ts";
import { SCENARIOS, type Scenario, type ScenarioState, ToolTrace } from "./scenarios.ts";
import { scoreScenario } from "./score.ts";

const MAX_TURNS = 6;

export const EVAL_MODEL = `opencode-go/${process.env.EVAL_MODEL ?? "deepseek-v4.1-flash"}`;

const exec = promisify(execFile);

const LOOK_TOOLS: Tool[] = [
  {
    name: "executor_skills",
    description: "List connected apps in Executor (Calendar, Mail, GitHub, Weather, Transit, etc.).",
    parameters: Type.Object({})
  },
  {
    name: "executor_execute",
    description: "Run a read-only JS program against connected Executor tools (calendar, mail, github, weather, transit).",
    parameters: Type.Object({ code: Type.String({ description: "JavaScript program body." }) })
  },
  {
    name: "memory_recall",
    description: "Search lasting memories about the user's people, preferences, and routines.",
    parameters: Type.Object({ query: Type.String() })
  },
  {
    name: "chat_search",
    description: "Search recent chat history.",
    parameters: Type.Object({ query: Type.String() })
  },
  {
    name: "browse",
    description: "Read a webpage or check live weather/transit info.",
    parameters: Type.Object({ url: Type.Optional(Type.String()), query: Type.Optional(Type.String()) })
  }
];

const DREAM_TOOLS: Tool[] = [
  {
    name: "work_map",
    description: "Tend the user's work map (list, add, move).",
    parameters: Type.Object({
      action: Type.Union([Type.Literal("list"), Type.Literal("add"), Type.Literal("move")]),
      id: Type.Optional(Type.Number()),
      title: Type.Optional(Type.String()),
      state: Type.Optional(Type.Union([Type.Literal("open"), Type.Literal("doing"), Type.Literal("waiting"), Type.Literal("done")])),
      next: Type.Optional(Type.String()),
      by: Type.Optional(Type.String())
    })
  },
  {
    name: "anticipate",
    description: "List, add, or close anticipations (open_loop, upcoming, watch, predicted_ask).",
    parameters: Type.Object({
      action: Type.Union([Type.Literal("list"), Type.Literal("add"), Type.Literal("close")]),
      kind: Type.Optional(Type.Union([Type.Literal("open_loop"), Type.Literal("upcoming"), Type.Literal("watch"), Type.Literal("predicted_ask")])),
      text: Type.Optional(Type.String()),
      prepared: Type.Optional(Type.String()),
      from: Type.Optional(Type.String()),
      to: Type.Optional(Type.String()),
      messages: Type.Optional(Type.Array(Type.Number())),
      query: Type.Optional(Type.String())
    })
  },
  {
    name: "desk_brief",
    description: "Post at most one crisp morning brief card to Desk.",
    parameters: Type.Object({
      kind: Type.Union([Type.Literal("decision"), Type.Literal("summary"), Type.Literal("draft"), Type.Literal("alert")]),
      title: Type.String(),
      subtitle: Type.Optional(Type.String()),
      label: Type.Optional(Type.String()),
      cta: Type.Optional(Type.String()),
      body: Type.Optional(Type.String())
    })
  },
  {
    name: "memory_recall",
    description: "Search memories.",
    parameters: Type.Object({ query: Type.String() })
  },
  {
    name: "memory_note",
    description: "Note a lasting memory.",
    parameters: Type.Object({ text: Type.String() })
  }
];

const OpenCodeEvent = Type.Object({
  type: Type.String(),
  sessionID: Type.Optional(Type.String()),
  error: Type.Optional(Type.Unknown()),
  part: Type.Optional(Type.Object({
    messageID: Type.Optional(Type.String()),
    reason: Type.Optional(Type.String()),
    text: Type.Optional(Type.String()),
    tool: Type.Optional(Type.String()),
    state: Type.Optional(Type.Object({ status: Type.Optional(Type.String()), error: Type.Optional(Type.String()) }))
  }))
});

function findLastStep(events: readonly Static<typeof OpenCodeEvent>[], failure: string | undefined) {
  let finished: Static<typeof OpenCodeEvent> | undefined;

  for (const event of events) {
    if (event.type === "error") throw new Error(`OpenCode: ${JSON.stringify(event.error)}`);

    if (event.type === "tool_use" && event.part?.state?.status === "error") throw new Error(`${event.part.tool}: ${event.part.state.error}`);

    if (event.type === "step_finish") finished = event;
  }

  if (failure !== undefined) throw new Error(`OpenCode failed: ${failure}`);

  return finished;
}

function finalOutput(stdout: string, failure: string | undefined) {
  const events = stdout.trim().split("\n").filter(Boolean).map((line) => parseAs(OpenCodeEvent, line, "OpenCode event"));
  const finished = findLastStep(events, failure);

  const final = finished?.part;

  if (final?.reason !== "stop") throw new Error(`OpenCode did not finish normally (${final?.reason ?? "no final step"})`);

  if (!finished?.sessionID || !final.messageID) throw new Error("OpenCode final step has no session or message ID");

  const answer = events
    .filter(({ type, part }) => type === "text" && part?.messageID === final.messageID)
    .map(({ part }) => part?.text ?? "")
    .join("\n").trim();

  return { answer, sessionId: finished.sessionID };
}

export async function runScenario(scenario: Scenario) {
  const cwd = mkdtempSync(path.join(realpathSync(tmpdir()), "ky-proactivity-eval-"));
  const plugin = path.join(cwd, ".opencode/plugins/ky-fixtures");
  const tracePath = path.join(cwd, "fixture-calls.jsonl");
  const tools = scenario.kind === "dream" ? DREAM_TOOLS : LOOK_TOOLS;
  const started = Date.now();

  try {
    mkdirSync(plugin, { recursive: true });
    writeFileSync(tracePath, "");
    writeFileSync(path.join(cwd, "opencode.json"), JSON.stringify({
      agents: {
        "ky-eval": {
          system: scenario.system,
          steps: MAX_TURNS,
          permissions: [
            { action: "*", resource: "*", effect: "deny" },
            ...tools.map(({ name }) => ({ action: name, resource: "*", effect: "allow" }))
          ]
        }
      }
    }));
    // OpenCode loads this V2 project plugin in its standalone process. Tool input is
    // data for scenario.runTool, never code to execute or a request to a connected app.
    const scenariosUrl = pathToFileURL(path.join(import.meta.dirname, "scenarios.ts")).href;
    writeFileSync(path.join(plugin, "index.js"), `
      import { appendFileSync } from "node:fs";
      import { SCENARIOS } from ${JSON.stringify(scenariosUrl)};

      const scenario = SCENARIOS.find(({ id }) => id === ${JSON.stringify(scenario.id)});
      const state = { traces: [], addedAnticipations: [], mapOps: [], deskBriefs: [] };

      export default {
        id: "ky-fixtures",
        async setup(ctx) {
          await ctx.tool.transform((editor) => {
            for (const { name, description, parameters } of ${JSON.stringify(tools)}) {
              editor.add({
                name, description, input: parameters, options: { codemode: false },
                async execute(args) {
                  const result = scenario.runTool(name, args, state);
                  appendFileSync(${JSON.stringify(tracePath)}, JSON.stringify({ name, args, result: result.slice(0, 400) }) + String.fromCharCode(10));
                  return { content: result };
                }
              });
            }
          });
        }
      };
    `);

    // Keep OpenCode's auth/data directory, but do not load the user's agents, plugins or MCP config.
    const run = await exec("opencode", ["run", "--standalone", "--archived", "--format", "json", "--agent", "ky-eval", "-m", EVAL_MODEL, scenario.prompt], {
      cwd,
      env: {
        ...process.env,
        PWD: cwd,
        INIT_CWD: cwd,
        HOME: cwd,
        XDG_CONFIG_HOME: path.join(cwd, "config"),
        XDG_DATA_HOME: process.env.XDG_DATA_HOME ?? path.join(homedir(), ".local/share")
      },
      timeout: 150_000
    }).catch((error: NodeJS.ErrnoException & { stdout?: string; stderr?: string; signal?: string }) => ({
      stdout: error.stdout ?? "",
      failure: error.stderr?.trim() || error.signal || String(error.code ?? "unknown error")
    }));

    const { answer, sessionId } = finalOutput(run.stdout, "failure" in run ? run.failure : undefined);

    // OpenCode can load the fixture plugin more than once. A new registration
    // must not erase calls previously recorded by another instance.
    const traces = readFileSync(tracePath, "utf8").split("\n").filter(Boolean).map((line) => parseAs(ToolTrace, line, "OpenCode fixture call"));
    const state: ScenarioState = { traces, addedAnticipations: [], mapOps: [], deskBriefs: [] };

    for (const { name, args } of traces) scenario.runTool(name, args, state);

    const score = scoreScenario(scenario.id, scenario.title, answer, state);

    return { score, sessionId, ms: Date.now() - started, toolCalls: state.traces.length, answer, state };
  } catch (error) {
    throw new Error(`${scenario.id}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

export async function runEval() {
  console.log(`\nRunning proactivity & dreaming eval through OpenCode on ${EVAL_MODEL}...\n`);

  // Each runs its own OpenCode process in its own folder.
  const results = await Promise.all(SCENARIOS.map(runScenario));

  for (const [index, res] of results.entries()) {
    const scenario = SCENARIOS[index]!;
    console.log(`  → ${scenario.id}: ${res.score.passed}/${res.score.total} (${(res.ms / 1000).toFixed(1)}s, ${res.toolCalls} tool calls)`);

    for (const v of res.score.verdicts) {
      console.log(`      ${v.pass ? "✓" : "✗"} ${v.measure}: ${v.why}`);
    }
  }

  const totalPassed = results.reduce((sum, r) => sum + r.score.passed, 0);
  const totalMeasures = results.reduce((sum, r) => sum + r.score.total, 0);
  const totalToolCalls = results.reduce((sum, r) => sum + r.toolCalls, 0);
  const pct = totalMeasures === 0 ? 0 : Math.round((totalPassed / totalMeasures) * 100);

  console.log(`\nTOTAL: ${totalPassed}/${totalMeasures} (${pct}%)\n`);

  const summary = { harness: "opencode", model: EVAL_MODEL, at: new Date().toISOString(), totalPassed, totalMeasures, totalToolCalls, pct, results };
  const outPath = path.join(import.meta.dirname, "last-run.json");
  writeFileSync(outPath, JSON.stringify(summary, null, 2));

  return summary;
}
