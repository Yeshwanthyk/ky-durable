import type { AssistantMessage } from "@earendil-works/pi-ai";
import { type AgentEvent, watchEvents } from "../events";
import { describe, expect, it } from "vitest";
import { EMPTY_VIEW, reduceEvents, type PiSessionView } from "../view";
import { inside, snapshotView, submit, wait } from "./drive";

/**
 * Watch the root session's events until a run ends: the folded view and the
 * event types. `subscribed` settles once the watcher listens, so a run
 * submitted after it is seen from its start.
 */
type Watch = { subscribed: Promise<void>; done: Promise<{ view: PiSessionView; types: string[]; drafts: string[] }> };

function watch(name: string): Watch {
  let listening = () => {};

  const subscribed = new Promise<void>((resolve) => {
    listening = resolve;
  });

  const done = inside(name, async (agent) => {
    const stream = await watchEvents(agent.harness);
    let view = reduceEvents(EMPTY_VIEW, [stream.snapshot]);
    const types: string[] = ["snapshot"];
    // A streaming tool call's arguments after each batch, as the page would draw them.
    const drafts: string[] = [];

    await new Promise<void>((resolve) => {
      stream.start(async (events: readonly AgentEvent[]) => {
        types.push(...events.map((event) => event.type));
        view = reduceEvents(view, events);
        const call = view.live?.parts.find((part) => part.type === "tool-call");

        if (call?.type === "tool-call") drafts.push(JSON.stringify(call.arguments));

        if (events.some((event) => event.type === "run_end")) resolve();
      });

      listening();
    });

    await stream.stop();

    return { view, types, drafts };
  });

  return { subscribed, done };
}

/**
 * `reduceEvents` folds pi's agent events into this app's view, on the server
 * for a snapshot and in the browser for streamed batches. A client that
 * follows a run and one that joins after it must end up with the same view.
 */
describe("the session view", () => {
  it("folds a run's events into the same view a late joiner gets", async () => {
    const name = crypto.randomUUID();
    const watching = watch(name);

    await watching.subscribed;

    const receipt = await submit(name, "multiply 5");

    await wait(name, receipt.operationId);

    const { view, types } = await watching.done;

    for (const type of ["run_start", "tool_execution_start", "tool_execution_end", "run_end"]) {
      expect(types).toContain(type);
    }

    const late = await snapshotView(name);
    expect(view.messages).toEqual(late.messages);
    expect(late.running).toBe(false);
  });

  it("grows a tool call's arguments as they stream, ending on the call that ran", async () => {
    const name = crypto.randomUUID();
    const watching = watch(name);
    const args = { title: "Trip", blocks: [{ type: "status", text: "Booking the flights to Lisbon for Friday", tone: "info" }] };

    await watching.subscribed;
    await wait(name, (await submit(name, `slowly tool ui ${JSON.stringify(args)}`)).operationId);

    const { view, drafts } = await watching.done;
    const texts = drafts.flatMap((draft) => /"text":"([^"]*)/.exec(draft)?.[1] ?? []);

    expect(texts.some((text) => text.length > 0 && text.length < args.blocks[0]!.text.length)).toBe(true);
    expect(texts.every((text) => args.blocks[0]!.text.startsWith(text))).toBe(true);
    expect(view.messages.flatMap((message) => message.parts).find((part) => part.type === "tool-call")).toMatchObject({ name: "ui", arguments: args });
  });
});

/** A streaming answer as pi commits it: its blocks so far, from the generation that began at `timestamp`. */
const partial = (content: AssistantMessage["content"], timestamp = 1): AssistantMessage => ({
  role: "assistant",
  content,
  api: "openai-completions",
  provider: "test",
  model: "test",
  usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
  stopReason: "stop",
  timestamp
});

/** A step of a run: the answer being written, and the ones already in the chat. */
type Step = { readonly writing?: AssistantMessage; readonly said?: readonly AssistantMessage[] };

/** What ky sends a client that joins at `steps[0]`, and the view it folds after each step. */
async function streamed(steps: readonly Step[]): Promise<{ sent: AgentEvent[][]; views: PiSessionView[] }> {
  const inbox = { items: [] };

  const values = steps.map(({ writing, said = [] }) => ({
    conversation: { id: 1 },
    entries: said.map((message, index) => ({ id: index + 1, conversationId: 1, kind: "pi.assistant", model: [message] })),
    docs: { "pi.live": { run: {}, generation: { attempt: 1, message: writing } }, "pi.inbox": inbox }
  }));

  let publish: (call: { kind: "value"; value: unknown }) => Promise<void> = async () => {};

  const watch = { value: values[0], start: (listener: typeof publish) => void (publish = listener), stop: async () => {} };
  const harness = { session: () => ({ watch: async () => watch }), pi: async () => ({ observeCommits: () => ({ detach() {} }) }) };
  // SAFETY: watchEvents reads only these of the harness, and of a view only the fields above.
  const stream = await watchEvents(harness as never);
  const sent: AgentEvent[][] = [];

  stream.start((events) => void sent.push([...events]));
  let view = reduceEvents(EMPTY_VIEW, [stream.snapshot]);
  const views = [view];

  for (const value of values.slice(1)) {
    const before = sent.length;

    await publish({ kind: "value", value });
    // Events go out in a chain of promises.
    await new Promise((resolve) => setTimeout(resolve, 0));

    for (const events of sent.slice(before)) view = reduceEvents(view, structuredClone(events));
    views.push(view);
  }

  await stream.stop();

  return { sent, views };
}

describe("an answer as it is written", () => {
  const long = "All of this was sent before. ".repeat(200);
  const call = (path: string) => ({ type: "toolCall" as const, id: "c1", name: "read", arguments: { path } });

  it.each<[string, Step[]]>([
    ["text and thinking that grow", [{ writing: partial([{ type: "thinking", thinking: long }]) }, { writing: partial([{ type: "thinking", thinking: `${long}Hm.` }, { type: "text", text: "Yes" }]) }, { writing: partial([{ type: "thinking", thinking: `${long}Hm.` }, { type: "text", text: "Yes, \u{1f600}" }]) }]],
    ["a tool call after the text", [{ writing: partial([{ type: "text", text: long }]) }, { writing: partial([{ type: "text", text: long }, call("a")]) }, { writing: partial([{ type: "text", text: long }, call("a.txt")]) }]]
  ])("sends only what was added: %s", async (_name, steps) => {
    const { sent, views } = await streamed(steps);

    expect(JSON.stringify(sent)).not.toContain(long);

    for (const [index, step] of steps.entries()) expect(views[index]!.live).toEqual((await streamed([step])).views[0]!.live);
  });

  it.each<[string, Step[]]>([
    ["text that was rewritten", [{ writing: partial([{ type: "text", text: "One two" }]) }, { writing: partial([{ type: "text", text: "One, two" }]) }]],
    ["fewer blocks", [{ writing: partial([{ type: "text", text: "One" }, call("a")]) }, { writing: partial([{ type: "text", text: "One" }]) }]],
    ["another attempt that starts the same", [{ writing: partial([{ type: "text", text: "One" }]) }, { writing: partial([{ type: "text", text: "One two" }], 2) }]],
    ["the next answer, seen together with the end of the last", [{ writing: partial([{ type: "text", text: "One" }]) }, { said: [partial([{ type: "text", text: "One" }])], writing: partial([{ type: "text", text: "One two" }]) }]]
  ])("shows the same as a client that joins then: %s", async (_name, steps) => {
    const { views } = await streamed(steps);

    for (const [index, step] of steps.entries()) expect(views[index]!.live).toEqual((await streamed([step])).views[0]!.live);
  });
});
