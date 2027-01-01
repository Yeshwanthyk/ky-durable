import { defineDoc, defineExtension, defineTool, type Extension, type ToolExecutionResult } from "@earendil-works/pi-durable";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { makeEdge } from "../core/edge";
import { isRefusal } from "../core/refusal";
import { toolReply as reply } from "../core/reply";
import { NoOneToShow, NoSuchLabel, NothingToAnswer, NothingToDraw, type UiCardArgs, UiCardInput } from "./contract";
import { drawsNothing, isChart, shownIn, unmatched } from "./marks";

const UI = "ui";

const INTERACTIVE = new Set(["choice", "input", "buttons"]);

type RunCardsDoc = { run: boolean; cards: Array<{ call: string; card: string }> };

export const RunCards = defineDoc<RunCardsDoc>({
  kind: "ky.run-cards",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  checkpointWhen: () => false,
  initial: () => ({ run: false, cards: [] })
});

const asks = (card: UiCardArgs) => card.blocks.some((block) => INTERACTIVE.has(block.type));

/** Fails for a card that would draw with something missing: a mark or a stat tied to no x label, or a chart with nothing on it. */
function drawn({ blocks }: UiCardArgs): Effect.Effect<void, NoSuchLabel | NothingToDraw> {
  if (shownIn(blocks).filter(isChart).some(drawsNothing)) return Effect.fail(new NothingToDraw());
  const lost = unmatched(blocks);

  return lost === null ? Effect.void : Effect.fail(new NoSuchLabel(lost));
}

const shown = (card: UiCardArgs): ToolExecutionResult => {
  if (!card.wait) return reply(asks(card) ? "Shown to the user; their answer, if any, arrives as a later message." : "Shown to the user.");

  return { ...reply("Shown to the user. Your turn ends here; their answer arrives as their next message."), control: { terminate: true } };
};

function show(card: UiCardArgs): Effect.Effect<ToolExecutionResult, NothingToAnswer | NoSuchLabel | NothingToDraw> {
  if (card.wait && !asks(card)) return Effect.fail(new NothingToAnswer());

  return Effect.as(drawn(card), shown(card));
}

function keep(doc: RunCardsDoc, call: string, { wait, ...card }: UiCardArgs): Effect.Effect<ToolExecutionResult, NoOneToShow | NoSuchLabel | NothingToDraw> {
  if (!doc.run) return Effect.fail(new NoOneToShow());

  return Effect.map(drawn(card), () => {
    if (!doc.cards.some((each) => each.call === call)) doc.cards.push({ call, card: JSON.stringify(card) });
    const answers = asks(card) ? " The user answers it in that chat, later, not to this run." : "";
    const waits = wait === true ? " wait does nothing in a run: your turn goes on; finish with your report." : "";

    return reply(`Kept: the card is posted to the user before your report once this run succeeds.${answers}${waits}`);
  });
}

export function uiExtension(chat: (session: string) => boolean): Extension {
  const edge = makeEdge(Layer.empty);
  const replied = (result: ToolExecutionResult | { readonly refused: string }) => (isRefusal(result) ? reply(result.refused, true) : result);

  return defineExtension({
    name: "ui",
    tools: [
      defineTool({
        name: UI,
        description:
          "Show a card: your answer as a picture, and questions the user taps to answer. Plain answers stay plain text.\n\n" +
          "title is the answer in one line (\"Winter coat, hat and mitts all day\"), not the topic. subtitle is the topic, date and place. " +
          "A text block right after is the second sentence. Do not repeat the card in your message.\n\n" +
          "Pick one picture by the question, and no more blocks than it needs:\n" +
          "- what should I…? → title, one sentence, at most a line chart with aside\n" +
          "- when? → a line chart with marks and no series\n" +
          "- how does it change? → a line chart; add stats only for numbers the user asked about\n" +
          "- how much against a limit? → one stacked bar with a marks level\n" +
          "- A or B? → bars side by side, then a choice\n" +
          "- how is it going? → a list with a tone per item (success done, info now, none for what is left); send the same id again to update\n" +
          "- what is the plan? → a list with a clock time in each meta\n" +
          "- may I? → the draft quoted in text, then buttons\n" +
          "- shares of a whole → a donut; exact values to look up → a table; what it looks like → an image\n" +
          "- anything else rich → a page you published with the site tool\n" +
          "The same data takes a different form for a different question. Do not reuse the last card's layout unless the question is the same kind. No block is required.\n\n" +
          "marks say what the numbers cannot: {label, at, to} is a stretch between two x labels, {label, at} a moment, {label, y} a level. " +
          "A stat with at and to is tied to that stretch of the chart. Write x labels exactly as in x. A missing value is null, never 0.\n\n" +
          "Every word and number comes from the data you show. Name a condition once, in the source's word (never \"rain\" where the data says snow), " +
          "and put it on the chart as a mark, not in a stat. A tied stat must be a number its stretch shows. No emoji.\n\n" +
          "color is the card's one colour: ink, clay, moss, tide or plum. Pick it to suit the subject (clay for a dinner, tide for a swim, plum for a concert), " +
          "keep it for the same ongoing subject, and leave it out when nothing calls for one. It never means good or bad; that is tone.\n\n" +
          "To show a routine you made or changed, name it in a routine block by its id: the card shows it as it is now, kept current, so write no status for it. " +
          "The user's taps arrive as their next message: a choice as its label (several joined by \", \"), " +
          "a field as its text, a button as its reply; with several questions, one line each as \"label: answer\". " +
          "A later card with the same id replaces the old where it first showed, and the thread notes the update. " +
          "With wait, call it last, alone: your turn ends there. " +
          "In an automation's run the card is posted before your report once the run succeeds, and wait does nothing: your run goes on. " +
          "It may still ask (a choice, a field, buttons): the user's answer arrives later in that chat, for the chat's agent, not for your run.",
        parameters: UiCardInput,
        replay: "safe",
        execute: async (args, api, context) => {
          if (chat(String(api.conversationId))) return replied(edge.run(show(args)));

          return replied(await api.commit(async (tx) => edge.run(keep(await tx.doc(RunCards, api.conversationId), api.callId, args)), context));
        }
      })
    ]
  });
}
