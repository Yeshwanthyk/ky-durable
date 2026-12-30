import { ROOT_SESSION } from "agents/harness/pi";
import { describe, expect, it } from "vitest";
import type { ChatStates } from "../protocol";
import { connect, follow, gateStarted, inside, submit, until, wait } from "./drive";

/**
 * What the sidebar's marks say of each chat (src/history/wiring.ts chatStates), sent with the chats as turns start
 * and end, through ky's real PiAgent on the fake models.
 */

const CARD = { title: "Pick one", icon: "search", wait: true, blocks: [{ type: "choice", label: "Which?", options: [{ label: "A" }, { label: "B" }] }] };

// SAFETY: a `chats` frame that names states carries the map the server built.
const newest = (frames: ReadonlyArray<{ readonly type: string }>) =>
  frames.flatMap((frame) => (frame.type === "chats" && "states" in frame ? [frame.states as ChatStates] : [])).at(-1);

describe("chat states", () => {
  it("say a chat works, waits on a card, failed, and is idle again, as each happens", async () => {
    const name = "chat-states";
    const client = follow(await connect(name));

    const shows = (state: ChatStates[string] | undefined) =>
      until(async () => {
        const states = newest(client.frames);

        return states !== undefined && states[ROOT_SESSION] === state;
      }, `the main chat to be ${state ?? "idle"}`);

    await shows(undefined);
    const gate = await submit(name, "gate");
    await gateStarted(name, 1);
    await shows("working");
    await inside(name, (instance) => instance.harness.session(ROOT_SESSION).abort());
    await wait(name, gate.operationId);
    // Stopped by the user is no failure.
    await shows(undefined);

    await submit(name, `tool ui ${JSON.stringify(CARD)}`);
    await shows("asking");

    await submit(name, "model-refuses");
    await shows("failed");

    await submit(name, "hello");
    await shows(undefined);
    expect(newest(client.frames)).toEqual({});
  });

  it("leave an archived chat out", async () => {
    const name = "chat-states-archived";
    const client = follow(await connect(name));
    const session = await inside(name, (instance) => instance.newChat());
    await inside(name, async (instance) => void (await instance.harness.session(session).submit("model-refuses")));
    await until(async () => newest(client.frames)?.[session] === "failed", "the side chat to fail");
    await inside(name, (instance) => instance.chats.archive(session, true));
    await until(async () => newest(client.frames)?.[session] === undefined, "the archived chat to be left out");
  });
});
