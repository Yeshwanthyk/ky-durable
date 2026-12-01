import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import { EVAL_MODEL, runScenario } from "./run.ts";
import { SCENARIOS } from "./scenarios.ts";

function candidatePrompt(prompt: string, anchor: string, addendum: string | undefined, briefRules: string | undefined): string {
  const candidate = briefRules
    ? prompt.replace(/\n- \*\*brief\*\*[\s\S]*?(?=\n- \*\*tell\*\*)/, () => `\n${briefRules}`)
    : prompt.replace(anchor, `\n${addendum}\n${anchor}`);

  if (candidate === prompt) throw new Error("The candidate did not change the prompt");

  return candidate;
}

// Keep fixtures, tools, model, and scoring identical. Only this prompt addition changes.
it.runIf(process.env.RUN_EVAL_AB === "1")("compares one look-prompt addition on a named fixture", async () => {
  const addendum = process.env.EVAL_LOOK_ADDENDUM?.trim();
  const briefRules = process.env.EVAL_LOOK_BRIEF_RULES?.trim();
  const scenarioId = process.env.EVAL_AB_SCENARIO ?? "place-second-order";
  const baseline = SCENARIOS.find(({ id, kind }) => id === scenarioId && kind === "look");
  const anchor = "\n## Output format";

  if (!baseline?.prompt.includes(anchor) || Boolean(addendum) === Boolean(briefRules)) throw new Error("Select a look fixture and exactly one of EVAL_LOOK_ADDENDUM or EVAL_LOOK_BRIEF_RULES");

  const treatmentPrompt = candidatePrompt(baseline.prompt, anchor, addendum, briefRules);

  const treatment = { ...baseline, prompt: treatmentPrompt };
  const output = path.resolve(import.meta.dirname, "../../../test-results/proactivity", process.env.EVAL_AB_REPORT ?? "place-ab.json");
  const trials = [];

  for (let pair = 1; pair <= 3; pair++) {
    const arms = pair % 2 === 1 ? ["baseline", "treatment"] as const : ["treatment", "baseline"] as const;

    for (const arm of arms) {
      const result = await runScenario(arm === "baseline" ? baseline : treatment);
      trials.push({ pair, arm, ...result });
      console.log(`Pair ${pair} · ${arm}: ${result.score.passed}/${result.score.total}, ${result.toolCalls} fixture calls`);
    }
  }

  mkdirSync(path.dirname(output), { recursive: true });
  writeFileSync(output, JSON.stringify({ model: EVAL_MODEL, scenarioId, addendum, briefRules, at: new Date().toISOString(), trials }, null, 2));
  expect(trials).toHaveLength(6);
}, 600_000);
