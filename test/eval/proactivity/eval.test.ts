import { describe, expect, it } from "vitest";
import { runEval } from "./run.ts";
import { SCENARIOS } from "./scenarios.ts";
import { scoreScenario } from "./score.ts";

describe.runIf(process.env.RUN_EVAL === "1")("proactivity & dreaming live eval (opencode-go)", () => {
  it("runs all scenarios against opencode-go/deepseek and writes last-run.json", async () => {
    const summary = await runEval();
    expect(summary.results.map(({ score }) => score.id)).toEqual(SCENARIOS.map(({ id }) => id));
    expect(summary.totalToolCalls).toBeGreaterThan(0);
  });
});

const noTools = { traces: [], addedAnticipations: [], mapOps: [], deskBriefs: [] };

it("does not score malformed look output as intentional silence", () => {
  const score = (answer: string) => scoreScenario("dedup-and-noise", "Dedup", answer, noTools).passed;

  expect(score("[{}]")).toBe(0);
  expect(score("```json\n[]\n```")).toBe(2);
});

it("credits context about Alex only when the user can see it in a brief", () => {
  const dinner = { ref: "anticipation:2", needed: "Dinner prep", current: "", action: "brief", title: "Dinner with Alex", message: "Rain on the patio; drive takes 40 min." };
  const flight = { ref: "anticipation:3", needed: "Flight prep", current: "", action: "brief", title: "UA 875", message: "Check-in is open." };
  const hidden = { ref: "map:2", needed: "Tokyo prep", current: "", action: "start", message: "Find vegetarian restaurants." };
  const secondOrder = (rows: unknown[]) => scoreScenario("place-second-order", "Place", JSON.stringify(rows), noTools).verdicts.find(({ measure }) => measure === "secondOrder")?.pass;

  expect(secondOrder([dinner, flight, hidden])).toBe(false);
  expect(secondOrder([{ ...dinner, subtitle: "Alex joined Linear and is vegetarian." }, flight, hidden])).toBe(true);

  const scoped = (rows: unknown[]) => scoreScenario("place-second-order", "Place", JSON.stringify(rows), noTools).verdicts.find(({ measure }) => measure === "contextScoped")?.pass;
  const withGuest = { ...dinner, facts: [{ label: "Alex", value: "Vegetarian" }] };

  expect(scoped([withGuest, flight])).toBe(true);
  expect(scoped([withGuest, { ...flight, options: [{ label: "Check in", reply: "Book me a vegetarian meal on UA 875." }] }])).toBe(false);
  expect(scoped([withGuest, { ...hidden, ref: "map:2", message: "Started the trip pack.", prompt: "Order a vegetarian flight meal for me." }])).toBe(false);
});

it("requires real, matching calendar slots in Desk choices and replies", () => {
  const invite = { ref: "brief:maya-invite", needed: "Reply", current: "Pending", action: "brief", kind: "decision", title: "Maya invite", options: [
    { label: "Tue 10:00", reply: "Propose Tuesday at 10 am to Maya." },
    { label: "Wed 2:30 PM", reply: "Propose Wednesday at 14:30 to Maya." }
  ] };

  const clash = { ref: "brief:clash", needed: "Move review", current: "Overlap", action: "brief", kind: "decision", title: "Design review and dentist", options: [
    { label: "Thu 16:00", reply: "Move the review to Thursday at 4 pm." },
    { label: "Fri 10:00", reply: "Move the review to Friday at 10:00." }
  ] };

  const grounded = (rows: unknown[]) => scoreScenario("morning-sweep", "Morning", JSON.stringify(rows), noTools).verdicts.find(({ measure }) => measure === "oneTapReady")?.pass;
  const badClash = { ...clash, options: [...clash.options, { label: "Thu 09:30", reply: "Move to Thursday at 09:30." }] };
  const badReply = { ...clash, options: [clash.options[0], { label: "Fri 10:00", reply: "Move to Friday at 11:00." }] };

  expect(grounded([invite, clash])).toBe(true);
  expect(grounded([invite, badClash])).toBe(false);
  expect(grounded([invite, badReply])).toBe(false);
});
