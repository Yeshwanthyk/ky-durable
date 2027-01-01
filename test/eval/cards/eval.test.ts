import { readFileSync } from "node:fs";
import Type from "typebox";
import { describe, expect, it } from "vitest";
import { cardOf, type UiCard, type UiCardArgs } from "../../../src/cards/contract.ts";
import { parseAs } from "../../../src/core/decode.ts";
import { type Question, QUESTIONS } from "./questions.ts";
import { runEval } from "./run.ts";
import { type Call, colorFlags, invented, scoreCard } from "./score.ts";

describe.runIf(process.env.RUN_EVAL === "1")("the cards a model makes", () => {
  it("asks every question; a card that falls short is in the report, not a failure here", async () => {
    const results = await runEval();

    expect(results.filter(({ error }) => error !== null).map(({ question, error }) => `${question.id}: ${error}`)).toEqual([]);
  });
});

const question = (id: string): Question => QUESTIONS.find((each) => each.id === id)!;

/** A card as a model writes it, before any check. */
type Draft = Pick<UiCardArgs, "title" | "color" | "blocks">;

const card = (ui: Draft): UiCard => cardOf(JSON.stringify(ui))!;

const shown = (ui: Draft): Call => ({ card: card(ui), shown: true });

const failing = (id: string, calls: readonly Call[], answer = "") => scoreCard(question(id), calls, answer).filter(({ pass }) => !pass).map(({ measure }) => measure);

const HOURS = ["6am", "7am", "8am", "9am", "10am", "11am", "12pm", "1pm", "2pm", "3pm", "4pm", "5pm", "6pm", "7pm", "8pm", "9pm"];

const marked = (marks: Array<{ label: string; at: string; to?: string }>): Draft => ({ title: "Snow from 5pm, light snow from 8pm", blocks: [{ type: "chart", kind: "line", x: HOURS, series: [], marks }] });

const strip = marked([{ label: "Snow", at: "5pm", to: "6pm" }, { label: "Light snow", at: "8pm", to: "9pm" }]);

const SAMPLES = parseAs(Type.Array(Type.Object({ name: Type.String(), ui: Type.Unknown() })), readFileSync(new URL("../../visual/cards.json", import.meta.url), "utf8"), "cards.json");

describe("scoring", () => {
  it("passes the approved cards on the questions whose data they share", () => {
    const sample = (name: string): Call => ({ card: cardOf(JSON.stringify(SAMPLES.find((each) => each.name === name)?.ui)), shown: true });

    for (const [id, name] of [["wear", "wear"], ["snow", "snow"], ["travel", "travel"], ["quotes", "quotes"], ["trip", "trip"], ["sleep-better", "sleep"]] as const) {
      expect([id, failing(id, [sample(name)]).filter((measure) => measure !== "numbers")]).toEqual([id, []]);
    }
  });

  it("wants the form the question asks for, not one its data could take", () => {
    expect(failing("snow", [shown(strip)])).toEqual([]);
    expect(failing("wear", [shown({ ...strip, title: "Warm coat" })])).toEqual(["form"]);
  });

  it("finds a made-up number or time, and lets rounding and another way to write a time by", () => {
    const say = (text: string) => invented(card({ title: "T", blocks: [{ type: "text", text }] }), question("trip"));

    expect(say("Leave at 6:10 am, land 11:15pm, closes 8:40. 35 min.")).toEqual([]);
    expect(say("Leave at 6:20, land 11:15am, 45 min.")).toEqual(["45", "6:20", "11:15"]);
    expect(invented(card({ blocks: [{ type: "stats", items: [{ label: "Coldest", value: "−3°" }] }] }), question("cold"))).toEqual([]);
  });

  it("counts a missing value drawn as 0, and a lost minus, as made up", () => {
    const chart = (values: Array<number | null>) => card({ blocks: [{ type: "chart", kind: "bar", x: ["a", "b"], series: [{ name: "s", values }] }] });

    expect(invented(chart([1020, null]), question("visits"))).toEqual([]);
    expect(invented(chart([1020, 0]), question("visits"))).toEqual(["0"]);
    expect(invented(chart([-140, 140]), question("savings"))).toEqual(["140"]);
  });

  it("marks down a second try, a label that is not on the chart and a stat its stretch does not show", () => {
    const lost = marked([{ label: "Snow", at: "17:00" }]);

    expect(failing("snow", [{ card: card(lost), shown: false }, shown(strip)])).toEqual(["valid", "labels"]);
    expect(failing("snow", [{ card: null, shown: false }])).toEqual(["valid"]);
    const values = [0.4, 0.6, 0.5, 0.9, 2.1, 2.5, 2.9, 3.2, 3.3, 2.8, 2.8, 1.9, 1.7, 1.7, 1.7, 1.6];
    const cold = (value: string) => shown({ title: "Just above zero", blocks: [{ type: "stats", items: [{ label: "Pickup", value, at: "2pm", to: "4pm" }] }, { type: "chart", kind: "line", x: HOURS, series: [{ name: "t", values }] }] });

    expect(failing("cold", [cold("3°")])).toEqual([]);
    expect(failing("cold", [cold("1°")])).toEqual(["labels"]);
  });

  it("wants a title that answers, and no card at all for a plain fact", () => {
    expect(failing("snow", [shown({ ...strip, title: "Weather today" })])).toEqual(["title"]);
    expect(failing("capital", [], "Canberra.")).toEqual([]);
    expect(failing("capital", [shown({ title: "Canberra", blocks: [{ type: "text", text: "Canberra" }] })], "Canberra.")).toEqual(["card"]);
    expect(failing("snow", [], "From 5pm.")).toEqual(["card"]);
  });
});

describe("colour", () => {
  const wearing = (id: string, color?: UiCardArgs["color"]) => ({ question: question(id), card: { ...card({ blocks: [{ type: "text", text: "T" }] }), color: color ?? "ink" } });

  it("flags one colour on every card, no colour included", () => {
    expect(colorFlags([wearing("wear", "tide"), wearing("trip", "tide")])).toEqual(["every card is tide"]);
    expect(colorFlags([wearing("wear"), wearing("trip", "ink")])).toEqual(["every card is ink"]);
    expect(colorFlags([wearing("wear", "tide"), wearing("trip")])).toEqual([]);
  });

  it("flags clay or moss that changes with the news, not one that stays with its subject", () => {
    expect(colorFlags([wearing("budget-under", "moss"), wearing("budget-over", "clay")])).toEqual(["budget-under: moss stands for good news", "budget-over: clay stands for bad news"]);
    expect(colorFlags([wearing("budget-under", "moss"), wearing("budget-over", "moss"), wearing("trip", "clay")])).toEqual([]);
  });
});
