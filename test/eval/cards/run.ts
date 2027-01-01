import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import Type from "typebox";
import { preamble } from "../../../src/avatars/contract.ts";
import { cardOf } from "../../../src/cards/contract.ts";
import { parseAs } from "../../../src/core/decode.ts";
import { type Question, QUESTIONS } from "./questions.ts";
import { type Call, colorFlags, lastShown, scoreCard } from "./score.ts";

const REPO = path.join(import.meta.dirname, "../../..");

const asked = process.env.EVAL_MODEL ?? "deepseek-v4.1-flash";

const MODEL = asked.includes("/") ? asked : `opencode-go/${asked}`;

const OUT = path.join(REPO, "test-results/cards", MODEL.replaceAll(/[^\w.-]+/g, "-"));

const MAX_TURNS = 6;

/** How many OpenCode processes run at once: each takes a few hundred MB. */
const AT_ONCE = 8;

const exec = promisify(execFile);

const LOOK_UP = { name: "look_up", description: "Read the data the user's question is about.", parameters: Type.Object({}) };

const SYSTEM = `${preamble({ executor: false })}\n\nIn this chat your only tools are look_up, which reads the data the user's question is about, and ui. Call look_up first.`;

const Recorded = Type.Object({ args: Type.Unknown(), refused: Type.Union([Type.String(), Type.Null()]) });

const Event = Type.Object({
  type: Type.String(),
  error: Type.Optional(Type.Unknown()),
  part: Type.Optional(
    Type.Object({
      text: Type.Optional(Type.String()),
      tool: Type.Optional(Type.String()),
      state: Type.Optional(Type.Object({ status: Type.Optional(Type.String()) }))
    })
  )
});

const url = (file: string) => JSON.stringify(pathToFileURL(path.join(REPO, file)).href);

/** An OpenCode plugin with the two tools: look_up gives the fixture, and ui runs ky's own checks, writing down each call. */
const pluginFor = ({ data }: Question, calls: string) => `
  import { appendFileSync } from "node:fs";
  import { uiExtension } from ${url("src/cards/wiring.ts")};
  import { decodeOr } from ${url("src/core/decode.ts")};

  const [ui] = uiExtension(() => true).tools;

  async function show(args) {
    if (decodeOr(ui.parameters, args, null) === null) return { refused: "The card does not match the ui tool's schema." };
    const { output, isError } = await ui.execute(args, { conversationId: "eval" });
    const text = output.map((part) => part.text).join("");

    return isError ? { refused: text } : { text };
  }

  export default {
    id: "ky-cards",
    async setup(ctx) {
      await ctx.tool.transform((editor) => {
        editor.add({ ...${JSON.stringify({ name: LOOK_UP.name, description: LOOK_UP.description, input: LOOK_UP.parameters })}, options: { codemode: false }, execute: async () => ({ content: ${JSON.stringify(JSON.stringify(data))} }) });
        editor.add({
          name: ui.name, description: ui.description, input: ui.parameters, options: { codemode: false },
          async execute(args) {
            const { refused = null, text } = await show(args);
            appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ args, refused }) + String.fromCharCode(10));

            return { content: refused ?? text };
          }
        });
      });
    }
  };
`;

const linesOf = (text: string) => text.split("\n").filter(Boolean);

type Answer = { readonly answer: string; readonly calls: readonly Call[] };

/** What the model said and the cards it tried. One OpenCode turned away before the tool saw it is a try that showed nothing. */
function read(stdout: string, recorded: string): Answer {
  const events = linesOf(stdout).map((line) => parseAs(Event, line, "OpenCode event"));
  const failed = events.find(({ type }) => type === "error");

  if (failed) throw new Error(`OpenCode: ${JSON.stringify(failed.error)}`);
  const ran = linesOf(recorded).map((line) => parseAs(Recorded, line, "ui call"));
  const turnedAway = events.filter(({ type, part }) => type === "tool_use" && part?.tool === "ui" && part.state?.status === "error").map((): Call => ({ card: null, shown: false }));

  return {
    answer: events.flatMap(({ type, part }) => (type === "text" ? [part?.text ?? ""] : [])).join("\n").trim(),
    calls: [...turnedAway, ...ran.map(({ args, refused }): Call => ({ card: cardOf(JSON.stringify(args)), shown: refused === null }))]
  };
}

async function answerTo(question: Question): Promise<Answer> {
  const cwd = mkdtempSync(path.join(realpathSync(tmpdir()), "ky-cards-eval-"));
  const plugin = path.join(cwd, ".opencode/plugins/ky-cards");
  const calls = path.join(cwd, "ui-calls.jsonl");

  try {
    mkdirSync(plugin, { recursive: true });
    writeFileSync(calls, "");
    writeFileSync(path.join(plugin, "index.js"), pluginFor(question, calls));
    const permissions = [{ action: "*", resource: "*", effect: "deny" }, ...[LOOK_UP.name, "ui"].map((action) => ({ action, resource: "*", effect: "allow" }))];
    writeFileSync(path.join(cwd, "opencode.json"), JSON.stringify({ agents: { "ky-eval": { system: SYSTEM, steps: MAX_TURNS, permissions } } }));

    // OpenCode's sign-in is kept, but none of the user's agents, plugins or MCP servers.
    const { stdout } = await exec("opencode", ["run", "--standalone", "--archived", "--format", "json", "--agent", "ky-eval", "-m", MODEL, question.ask], {
      cwd,
      env: { ...process.env, PWD: cwd, INIT_CWD: cwd, HOME: cwd, XDG_CONFIG_HOME: path.join(cwd, "config"), XDG_DATA_HOME: process.env.XDG_DATA_HOME ?? path.join(homedir(), ".local/share") },
      timeout: 240_000
    });

    return read(stdout, readFileSync(calls, "utf8"));
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

async function runQuestion(question: Question) {
  const started = Date.now();

  try {
    const { answer, calls } = await answerTo(question);

    return { question, answer, calls, card: lastShown(calls), verdicts: scoreCard(question, calls, answer), ms: Date.now() - started, error: null };
  } catch (error) {
    return { question, answer: "", calls: [], card: null, verdicts: [], ms: Date.now() - started, error: error instanceof Error ? error.message : String(error) };
  }
}

type Result = Awaited<ReturnType<typeof runQuestion>>;

function print({ question, card, verdicts, ms, error }: Result): void {
  const color = card === null ? "" : `, ${card.color ?? "ink"}`;
  console.log(`  ${question.id} (${(ms / 1000).toFixed(1)}s${color})${error === null ? "" : ` did not run: ${error}`}`);

  for (const { measure, pass, why } of verdicts) console.log(`      ${pass ? "✓" : "✗"} ${measure}: ${why}`);
}

export async function runEval() {
  console.log(`\nAsking ${MODEL} ${QUESTIONS.length} questions...\n`);
  const results: Result[] = [];
  const waiting = [...QUESTIONS.entries()];

  // Each has its own OpenCode process in its own folder.
  const worker = async () => {
    for (let next = waiting.shift(); next !== undefined; next = waiting.shift()) results[next[0]] = await runQuestion(next[1]);
  };

  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  results.forEach(print);

  const verdicts = results.flatMap((result) => result.verdicts);
  const measures = [...new Set(verdicts.map(({ measure }) => measure))];
  const totals = measures.map((measure) => ({ measure, passed: verdicts.filter((each) => each.measure === measure && each.pass).length, of: verdicts.filter((each) => each.measure === measure).length }));
  const flags = colorFlags(results);

  console.log(`\n${totals.map(({ measure, passed, of }) => `${measure} ${passed}/${of}`).join(" · ")}`);
  console.log(`Colour: ${flags.length === 0 ? "nothing flagged" : flags.join("; ")}`);

  const cards = results.flatMap(({ question: { id, ask }, card }) => (card === null ? [] : [{ name: id, ask, ui: card }]));
  const rows = results.map(({ question: { id, ask }, card, ...rest }) => ({ id, ask, color: card === null ? null : (card.color ?? "ink"), ...rest }));
  mkdirSync(OUT, { recursive: true });
  writeFileSync(path.join(OUT, "cards.json"), JSON.stringify(cards, null, 2));
  writeFileSync(path.join(OUT, "run.json"), JSON.stringify({ model: MODEL, at: new Date().toISOString(), totals, flags, results: rows }, null, 2));
  console.log(`Saved ${cards.length} cards to ${path.join(OUT, "cards.json")}\n`);

  return results;
}
