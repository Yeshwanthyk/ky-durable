import * as Option from "effect/Option";
import { ROOT_SESSION } from "agents/harness/pi";
import { describe, expect, it } from "vitest";
import { localCron } from "../dreaming/contract";
import { heartbeats } from "../dreaming/pace";
import { browser, connectExecutor, fire, inside, snapshotView, type Tab, until } from "./drive";

/**
 * ky's looks over the day (src/dreaming/looks.ts) on its real Worker: booked at the user's look times while
 * Proactivity is on, and posting what a look decides in the main chat as ky's own message, as written. The fake
 * look answers with each `look> {row}` said in a chat (src/tests/stack.ts). What decide picks of any rows is
 * proved in test/invariants/looks.test.ts.
 */

/** The looks booked, each its time and cron, earliest first. */
const booked = (name: string) =>
  inside(name, async (instance) =>
    (await instance.automations.scheduler.list())
      .filter((schedule) => schedule.callback === "look")
      .map((schedule) => `${JSON.stringify(schedule.payload)} ${schedule.type === "cron" ? schedule.cron : schedule.type}`)
      .toSorted()
  );

/** What the looks are booked as in `zone` at `times`, with the default pace's heartbeats between them. */
const wanted = (times: readonly string[], zone: string | null) =>
  [...times, ...heartbeats(times, "balanced")].map((time) => `${JSON.stringify({ time })} ${localCron(Number(time.slice(0, 2)) * 60 + Number(time.slice(3)), zone)}`).toSorted();

const bookedAs = async (name: string, times: readonly string[], zone: string | null) => {
  await until(async () => JSON.stringify(await booked(name)) === JSON.stringify(wanted(times, zone)), `looks booked at ${times.join(", ")}`);
};

/** Each text ky said in the main chat, oldest first. */
const kySaid = (page: Tab) =>
  page
    .view()
    .messages.filter((message) => message.role === "assistant")
    .map((message) => message.parts.map((part) => (part.type === "text" ? part.text : "")).join(""));

const look = (row: Readonly<Record<string, string>>) => `look> ${JSON.stringify(row)}`;

describe("the looks' bookings", () => {
  it("are one a look time while Proactivity is on, booked again when the times, the zone or on and off change", async () => {
    const name = crypto.randomUUID();
    const page = await browser(name);
    const zone = await inside(name, (instance) => instance.automations.checkIns().zone);

    await bookedAs(name, ["08:00", "13:00", "18:00"], zone);

    expect(await page.send({ type: "set-looks", looks: ["21:00", "07:30", "07:30"] })).toMatchObject({ type: "result" });
    await bookedAs(name, ["07:30", "21:00"], zone);

    expect(await page.send({ type: "set-looks", looks: ["25:00"] })).toMatchObject({ type: "error" });
    expect(await page.send({ type: "set-looks", looks: ["06:00", "07:00", "08:00", "09:00", "10:00"] })).toMatchObject({ type: "error" });

    await inside(name, (instance) => instance.automations.setZone("Asia/Kolkata"));
    await bookedAs(name, ["07:30", "21:00"], "Asia/Kolkata");

    expect(await page.send({ type: "set-proactivity", level: "off" })).toMatchObject({ type: "result" });
    await bookedAs(name, [], "Asia/Kolkata");

    expect(await page.send({ type: "set-proactivity", level: "on" })).toMatchObject({ type: "result" });
    await bookedAs(name, ["07:30", "21:00"], "Asia/Kolkata");
    page.close();
  });
});

describe("a look", () => {
  it("posts what it decides in the main chat as written, starting no turn, records it, and says it once", async () => {
    const name = crypto.randomUUID();
    const page = await browser(name);
    await page.say('tool anticipate {"action":"add","kind":"open_loop","text":"Call the bank about the card"}');
    const [loop] = await inside(name, (instance) => instance.anticipations.open().map((row) => row.id));
    const ref = `anticipation:${loop}`;
    const said = "You still owe the bank a call about the card; they close at 17:00.";

    await page.say(
      [
        look({ ref, needed: "call the bank", current: "not called yet", action: "tell", message: said }),
        look({ ref: "memory:999", needed: "nothing", current: "nothing", action: "tell", message: "About a memory there is not." }),
        look({ ref, needed: "call the bank", current: "not called yet", action: "skip", message: "Skipped." })
      ].join(" ")
    );
    await page.until(() => !page.view().running);

    await inside(name, (instance) => instance.looks.run("08:00"));
    await page.until(() => kySaid(page).includes(said));

    // As written, last in the chat, with no answer to it: a post starts no turn.
    expect(kySaid(page).at(-1)).toBe(said);
    expect(kySaid(page).filter((text) => text === "About a memory there is not." || text === "Skipped.")).toEqual([]);
    expect(page.view().running).toBe(false);

    const [rows, looks] = await inside(name, (instance, state) => [
      state.storage.sql.exec<{ ref: string; item: string; text: string }>("SELECT ref, item, text FROM ky_surfaced WHERE kind = 'look'").toArray(),
      instance.feed.list().filter((task) => task.worker === "looks" && task.finished_at !== null).length
    ]);

    expect(rows).toMatchObject([{ ref, text: said }]);
    expect(rows[0]?.item).toMatch(new RegExp(`^look:\\d{4}-\\d{2}-\\d{2}:08:00:${ref}$`));
    expect(looks).toBe(1);
    // A look judges on the user's main model, as their chats do.
    const [session] = await inside(name, (instance) => instance.feed.list().filter((task) => task.worker === "looks").map((task) => task.session));
    expect((await snapshotView(name, session ?? undefined)).model).toEqual({ provider: "ky", modelId: "main" });

    // The next look weighs the same row: the user has not written since and its anticipation is still open, so it is
    // not said again.
    await inside(name, (instance) => instance.looks.run("13:00"));
    expect(kySaid(page).filter((text) => text === said)).toHaveLength(1);

    // The model reads the post as a notice in a user message, never as an assistant message of its own.
    await page.say("Thanks, calling now.");
    await page.until(() => !page.view().running);
    const asked = await inside(name, (instance) => instance.boundary.asked.find((users) => users.at(-1) === "Thanks, calling now."));
    expect(asked?.at(-2)).toBe(`[ky posted to the user, unasked] ${said}`);
    page.close();
  });

  it("writes the user's day at the head of the Desk without a word in the chat, and replaces it the next time", async () => {
    const name = crypto.randomUUID();
    const page = await browser(name);
    await page.say(look({ ref: "today", needed: "their day", current: "", action: "brief", kind: "summary", title: "Nothing until dinner" }));
    await page.until(() => !page.view().running);
    const before = kySaid(page).length;

    await inside(name, (instance) => instance.looks.run("08:00"));
    await inside(name, (instance) => instance.looks.run("13:00"));

    const days = await inside(name, (instance) => instance.briefs.list(0).map((brief) => ({ ref: brief.ref, id: brief.id, title: brief.title })));
    expect(days).toMatchObject([{ ref: "today", title: "Nothing until dinner" }]);
    expect(days[0]?.id).toContain(":13:00:");
    expect(kySaid(page)).toHaveLength(before);
    expect(await inside(name, (_instance, state) => state.storage.sql.exec("SELECT item FROM ky_surfaced WHERE kind IN ('look', 'post')").toArray())).toEqual([]);
    page.close();
  });

  it("between look times asks the model only when something changed, and a mail wakes one look that takes it once", async () => {
    const name = crypto.randomUUID();
    const page = await browser(name);
    const asked = () => inside(name, (instance) => instance.feed.list().filter((task) => task.worker === "looks").length);
    await page.say('tool anticipate {"action":"add","kind":"open_loop","text":"Call the bank about the card"}');
    await page.until(() => !page.view().running);

    // A look at a time always asks; the heartbeat after it, with nothing new, does not.
    await inside(name, (instance) => instance.looks.run("08:00"));
    expect(await asked()).toBe(1);
    await inside(name, (instance) => instance.looks.run("10:00"));
    expect(await asked()).toBe(1);

    // The user writes: the next heartbeat asks.
    await page.say("I moved the bank call to Friday.");
    await page.until(() => !page.view().running);
    await inside(name, (instance) => instance.looks.run("12:00"));
    expect(await asked()).toBe(2);

    // A mail is kept once however often it arrives, and the event look that reads it takes it alone.
    await inside(name, (instance) => {
      instance.arrived("mail:1", "mail", "Mail from the bank: your card is ready");
      instance.arrived("mail:1", "mail", "Mail from the bank: your card is ready");
    });
    expect(await inside(name, (instance) => instance.lookEvents.waiting().map((event) => event.id))).toEqual(["mail:1"]);
    await inside(name, (instance) => instance.looks.run("event"));
    expect(await asked()).toBe(3);
    const taken = await inside(name, (instance, state) => state.storage.sql.exec<{ look: string | null }>("SELECT look FROM ky_look_events").toArray());
    expect(taken).toHaveLength(1);
    expect(taken[0]?.look).toMatch(/^look-/);

    // Nothing waits now, so another event look asks nothing.
    await inside(name, (instance) => instance.looks.run("event"));
    expect(await asked()).toBe(3);

    // Quiet keeps to the look times: a heartbeat asks nothing even when the user wrote.
    expect(await page.send({ type: "set-pace", pace: "quiet" })).toMatchObject({ type: "result" });
    await page.say("And the card PIN arrived.");
    await page.until(() => !page.view().running);
    await inside(name, (instance) => instance.looks.run("14:00"));
    expect(await asked()).toBe(3);
    page.close();
  });

  it("asks again after any new or changed verdict, however many came before", async () => {
    const name = crypto.randomUUID();
    const page = await browser(name);
    const asked = () => inside(name, (instance) => instance.feed.list().filter((task) => task.worker === "looks").length);

    const judge = (n: number, verdict: { readonly verdict: "useful" | "not-useful"; readonly reason?: string }) =>
      inside(name, (instance) => {
        instance.surfaced.shown({ kind: "look", ref: `map:${n}`, item: `look:old:${n}`, text: `Post ${n}`, expiresAt: Date.now() + 60_000 });
        instance.verdicts.judge(Option.some({ item: `look:old:${n}`, ...verdict }));
      });

    for (let n = 0; n < 16; n++) await judge(n, { verdict: "useful" });
    await inside(name, (instance) => instance.looks.run("08:00"));
    await inside(name, (instance) => instance.looks.run("10:00"));
    expect(await asked()).toBe(1);

    await judge(16, { verdict: "useful" });
    await inside(name, (instance) => instance.looks.run("10:00"));
    expect(await asked()).toBe(2);

    // The same post judged again, with a reason this time.
    await judge(16, { verdict: "not-useful", reason: "I knew" });
    await inside(name, (instance) => instance.looks.run("12:00"));
    expect(await asked()).toBe(3);
    page.close();
  });

  it("tells an open Desk what ky keeps track of as it changes, and lets only the user put back what they cleared", async () => {
    const name = crypto.randomUUID();
    const page = await browser(name);
    const told: number[] = [];
    await inside(name, (instance) => instance.desk.onChange?.(() => told.push(instance.desk.view().map.length)));
    await page.say('tool work_map {"action":"add","title":"Pack for the trip","next":"find the bags"}');
    await page.until(() => !page.view().running);
    expect(told).toEqual([1]);
    const [item] = await inside(name, (instance) => instance.map.open().map((row) => row.id));
    const track = (action: "clear" | "undo") => page.send({ type: "track-item", item: item ?? 0, action });

    expect(await track("clear")).toMatchObject({ result: { map: [] } });
    expect(await inside(name, (instance) => instance.map.cleared(0).map((row) => row.title))).toEqual(["Pack for the trip"]);
    expect(await track("undo")).toMatchObject({ result: { map: [{ id: item, state: "open" }] } });
    expect(told).toEqual([1, 0, 1]);

    // A question about the item stays with it past the day, goes with it when it is cleared, and comes back with it.
    const day = 24 * 60 * 60_000;
    const ref = `map:${item}`;

    const asking = () =>
      inside(name, (instance) => instance.desk.view().briefs.filter((brief) => brief.status === "open" && brief.ref === ref).map((brief) => brief.id));

    await inside(name, (instance) => {
      const at = Date.now() - 2 * day;
      instance.briefs.post({ id: "q", ref, session: ROOT_SESSION, kind: "decision", title: "Which bags?" }, at);
    });
    expect(await asking()).toEqual(["q"]);
    await track("clear");
    expect(await asking()).toEqual([]);
    await track("undo");
    expect(await asking()).toEqual(["q"]);
    told.length = 0;

    // One ky closed is done for good.
    await page.say(`tool work_map {"action":"move","id":${item},"state":"done"}`);
    await page.until(() => !page.view().running);
    expect(await track("undo")).toMatchObject({ result: { refused: "That item can't be put back." } });
    expect(await inside(name, (instance) => instance.map.cleared(0))).toEqual([]);
    page.close();
  });

  it("starts work in a chat of its own, once, and says so", async () => {
    const name = crypto.randomUUID();
    const page = await browser(name);
    await page.say('tool work_map {"action":"add","title":"Pick a moving company","next":"compare the three quotes"}');
    await page.until(() => !page.view().running);
    const [item] = await inside(name, (instance) => instance.map.open().map((row) => row.id));
    const ref = `map:${item}`;
    const said = "I started comparing the three moving quotes.";
    await page.say(look({ ref, needed: "a mover", current: "three quotes in", action: "start", prompt: "Compare the three moving quotes.", message: said }));
    await page.until(() => !page.view().running);

    // What an open Desk is told, as it is told it.
    const told: Array<string | null | undefined> = [];
    await inside(name, (instance) => instance.desk.onChange?.(() => told.push(instance.desk.view().starts[0]?.verdict)));
    await inside(name, (instance) => instance.looks.run("08:00"));
    await page.until(() => kySaid(page).includes(said));
    const starts = await inside(name, (instance) => instance.lookEvents.starts(0));
    expect(starts).toHaveLength(1);
    expect(await inside(name, (instance) => instance.chats.openedBy(starts[0]?.session ?? ""))).toBe("ky");
    // The Desk lists it once, among what ky keeps track of, and not as a brief too.
    expect(await page.send({ type: "desk" })).toMatchObject({ type: "result", result: { briefs: [], starts: [{ id: starts[0]?.id }] } });
    expect(told).toContain(null);
    await page.send({ type: "judge-start", start: starts[0]?.id ?? "", verdict: "kept" });
    expect(told.at(-1)).toBe("kept");

    // The next look weighs the same row: the day's one start is spent.
    await inside(name, (instance) => instance.looks.run("13:00"));
    expect(await inside(name, (instance) => instance.lookEvents.starts(0))).toHaveLength(1);
    page.close();
  });

  it("uses the same chat for a start whose look was cut off before recording it", async () => {
    const name = crypto.randomUUID();
    const page = await browser(name);
    await page.say('tool work_map {"action":"add","title":"Pick a moving company","next":"compare the three quotes"}');
    await page.until(() => !page.view().running);
    const [item] = await inside(name, (instance) => instance.map.open().map((row) => row.id));
    await page.say(look({ ref: `map:${item}`, needed: "a mover", current: "three quotes in", action: "start", prompt: "Compare the three moving quotes.", message: "I started comparing the quotes." }));
    await page.until(() => !page.view().running);
    const kyChats = () => inside(name, (_instance, state) => state.storage.sql.exec("SELECT session FROM ky_chats WHERE opened_by = 'ky'").toArray().length);

    await inside(name, async (instance) => {
      const started = instance.lookEvents.started.bind(instance.lookEvents);
      instance.lookEvents.started = () => {
        instance.lookEvents.started = started;
        throw new Error("evicted before recording");
      };

      await instance.looks.run("08:00");
    });
    expect(await kyChats()).toBe(1);
    expect(await inside(name, (instance) => instance.lookEvents.starts(0))).toHaveLength(0);

    // The next look asks for other work: what the chat was opened for is still finished and said first.
    await page.say(look({ ref: `map:${item}`, needed: "a mover", current: "quotes in", action: "start", prompt: "Book the cheapest mover.", message: "I started booking a mover." }));
    await page.until(() => !page.view().running);
    await inside(name, (instance) => instance.looks.run("13:00"));
    expect(await inside(name, (instance) => instance.lookEvents.starts(0))).toMatchObject([{ title: "I started comparing the quotes." }]);
    expect(await inside(name, (instance) => instance.lookEvents.openings(Date.now()))).toEqual([]);
    await page.until(() => kySaid(page).includes("I started comparing the quotes."));
    expect(kySaid(page)).not.toContain("I started booking a mover.");
    expect(await kyChats()).toBe(1);
    page.close();
  });

  it("books its own next look for when it asks, one at a time, within the day's budget, and none when quiet", async () => {
    const name = crypto.randomUUID();
    const page = await browser(name);
    const asked = () => inside(name, (instance) => instance.feed.list().filter((task) => task.worker === "looks").length);
    const nextBooked = async () => (await booked(name)).filter((line) => line.startsWith(JSON.stringify({ time: "next" })));
    // A zone where it is about noon now, so an hour from now is inside the waking window whatever the clock says.
    const hoursAhead = 12 - new Date().getUTCHours();
    await inside(name, (instance) => instance.automations.setZone(hoursAhead === 0 ? "Etc/GMT" : `Etc/GMT${hoursAhead > 0 ? "-" : "+"}${Math.abs(hoursAhead)}`));
    expect(await page.send({ type: "set-looks", looks: ["06:00", "20:00"] })).toMatchObject({ type: "result" });
    const by = new Date(Date.now() + 60 * 60_000).toISOString();
    await page.say(look({ ref: "next", needed: "the bank's answer", current: "asked them", action: "next", by, message: "The bank said they'd reply within the hour." }));
    await page.until(() => !page.view().running);
    const before = kySaid(page).length;

    await inside(name, (instance) => instance.looks.run("06:00"));
    expect(await asked()).toBe(1);
    expect(await inside(name, (instance) => instance.lookEvents.next())).toEqual({ at: Date.parse(by), why: "The bank said they'd reply within the hour." });
    expect(await nextBooked()).toHaveLength(1);
    // Nothing the look said is posted for the booking itself.
    expect(kySaid(page)).toHaveLength(before);

    // The booked look asks while budget is left, and booking again replaces, never adds.
    await inside(name, (instance) => instance.looks.run("next"));
    expect(await asked()).toBe(2);
    expect(await nextBooked()).toHaveLength(1);

    // Quiet keeps to the look times: the booked look asks nothing and books nothing more.
    expect(await page.send({ type: "set-pace", pace: "quiet" })).toMatchObject({ type: "result" });
    await inside(name, (instance) => instance.looks.run("next"));
    expect(await asked()).toBe(2);
    expect(await nextBooked()).toHaveLength(0);
    expect(await inside(name, (instance) => instance.lookEvents.next())).toBeNull();
    page.close();
  });

  it("books what it wants looked at again as a check-in, moves the one that waits, and says news in the old brief's place", async () => {
    const name = crypto.randomUUID();
    const page = await browser(name);
    const checkIns = () => inside(name, async (instance) => (await instance.automations.list(false)).map(({ title, at, prompt, status }) => ({ title, at, prompt: prompt.replace(/Known on \S+Z:/, "Known then:"), status })));
    const briefs = () => inside(name, (instance) => instance.briefs.list(0).map((brief) => brief.title));
    // Asked by a mail, which one look takes, so each look answers with its row alone and the user has said nothing.
    const answers = (row: Readonly<Record<string, string>>) => inside(name, (instance) => instance.arrived(crypto.randomUUID(), "mail", look({ ref: "brief:summit", needed: "The summit's start", action: "brief", kind: "alert", ...row })));
    const check = (days: number) => new Date(Math.floor(Date.now() / 1000) * 1000 + days * 86_400_000).toISOString();

    const first = check(3);
    await answers({ current: "starts 09:00", title: "Summit at 9", check: first, prompt: "Read the programme page for a new start time." });
    await inside(name, (instance) => instance.looks.run("06:00"));
    expect(await briefs()).toEqual(["Summit at 9"]);
    expect(await checkIns()).toEqual([{ title: "The summit's start", at: Date.parse(first), prompt: "Read the programme page for a new start time.\nKnown then: starts 09:00", status: "active" }]);

    // Without news it is not said again; with it, the new brief takes the old one's place, and the same check-in moves.
    await answers({ current: "starts 09:00", title: "Summit still at 9" });
    await inside(name, (instance) => instance.looks.run("07:00"));
    expect(await briefs()).toEqual(["Summit at 9"]);
    const second = check(2);
    await answers({ current: "starts 08:15", title: "Summit moved to 8:15", changed: "It starts 45 minutes earlier", check: second, prompt: "Read it once more." });
    await inside(name, (instance) => instance.looks.run("08:00"));
    expect(await briefs()).toEqual(["Summit moved to 8:15"]);
    expect(await checkIns()).toMatchObject([{ at: Date.parse(second), prompt: "Read it once more.\nKnown then: starts 08:15" }]);

    // The user's switch in Activity stops them, and quiet books none.
    await inside(name, (instance) => instance.automations.setCheckIns(false));
    await answers({ current: "", needed: "The hotel", check: first, prompt: "Is it open?" });
    await inside(name, (instance) => instance.looks.run("09:00"));
    expect(await checkIns()).toMatchObject([{ title: "The summit's start", status: "paused" }]);
    await inside(name, (instance) => instance.automations.setCheckIns(true));
    expect(await page.send({ type: "set-pace", pace: "quiet" })).toMatchObject({ type: "result" });
    await answers({ current: "", needed: "The hotel", check: first, prompt: "Is it open?" });
    await inside(name, (instance) => instance.looks.run("10:00"));
    expect((await checkIns()).map((each) => each.title)).toEqual(["The summit's start"]);
    page.close();
  });

  it("takes none while Proactivity is off", async () => {
    const name = crypto.randomUUID();
    const page = await browser(name);
    expect(await page.send({ type: "set-proactivity", level: "off" })).toMatchObject({ type: "result" });

    await inside(name, (instance) => instance.looks.run("08:00"));
    expect(await inside(name, (instance) => instance.feed.list().filter((task) => task.worker === "looks"))).toEqual([]);
    page.close();
  });

  it("gives each manual look on the same day its own post id so a second Check now is not dropped", async () => {
    const name = crypto.randomUUID();
    const page = await browser(name);
    await page.say('tool anticipate {"action":"add","kind":"open_loop","text":"Call the bank about the card"}');
    const [loop] = await inside(name, (instance) => instance.anticipations.open().map((row) => row.id));
    const ref = `anticipation:${loop}`;

    const said = "Manual check: bank closes at 17:00.";
    await page.say(look({ ref, needed: "call the bank", current: "not called yet", action: "tell", message: said }));
    await page.until(() => !page.view().running);
    await inside(name, (instance) => instance.looks.run("manual"));
    await page.until(() => kySaid(page).filter((text) => text === said).length === 1);

    const firstBrief = await inside(name, (instance) => instance.briefs.list(0)[0]?.id);

    // The user writes back, so a second manual check on the same day may speak about the same ref again.
    await page.say("Still waiting on them.");
    await page.until(() => !page.view().running);
    await inside(name, (instance) => instance.looks.run("manual"));
    await page.until(() => kySaid(page).filter((text) => text === said).length === 2);

    const briefs = await inside(name, (instance) => instance.briefs.list(0));
    // The second takes the first one's place on the Desk, under an id of its own.
    expect(briefs).toHaveLength(1);
    expect(briefs[0]?.id).not.toBe(firstBrief);
    page.close();
  });

  it("keeps waiting events when a look is cut off before its posts are written, and never posts twice", async () => {
    const name = crypto.randomUUID();
    const page = await browser(name);
    await page.say('tool anticipate {"action":"add","kind":"open_loop","text":"Check the package delivery"}');
    const [loop] = await inside(name, (instance) => instance.anticipations.open().map((row) => row.id));
    const ref = `anticipation:${loop}`;
    const said = "Your package is out for delivery today.";

    await page.say(look({ ref, needed: "package", current: "out for delivery", action: "tell", message: said }));
    await page.until(() => !page.view().running);

    await inside(name, async (instance) => {
      instance.arrived("mail:evict", "mail", "Carrier: package out for delivery");
      const realPost = instance.briefs.post.bind(instance.briefs);
      instance.briefs.post = () => {
        instance.briefs.post = realPost;
        throw new Error("evicted before posting");
      };

      await instance.looks.run("08:00");
    });

    // Nothing was posted yet, so the event must still be claimable by the next look.
    expect(kySaid(page).filter((text) => text === said)).toHaveLength(0);
    await inside(name, (instance) => instance.looks.run("event"));
    await page.until(() => kySaid(page).filter((text) => text === said).length === 1);

    // Once posted, the event is consumed and a follow-up look does not post it again.
    await inside(name, (instance) => instance.looks.run("event"));
    expect(kySaid(page).filter((text) => text === said)).toHaveLength(1);
    expect(await inside(name, (instance) => instance.briefs.list(0))).toHaveLength(1);
    page.close();
  });

  it("does not treat a look's own ky.look post as news on the next heartbeat", async () => {
    const name = crypto.randomUUID();
    const page = await browser(name);
    const asked = () => inside(name, (instance) => instance.feed.list().filter((task) => task.worker === "looks").length);
    await page.say('tool anticipate {"action":"add","kind":"open_loop","text":"Call the bank about the card"}');
    const [loop] = await inside(name, (instance) => instance.anticipations.open().map((row) => row.id));
    const ref = `anticipation:${loop}`;
    const said = "You still owe the bank a call.";

    await page.say(look({ ref, needed: "call the bank", current: "not called yet", action: "tell", message: said }));
    await page.until(() => !page.view().running);

    // 08:00 posts a ky.look entry into the main chat.
    await inside(name, (instance) => instance.looks.run("08:00"));
    await page.until(() => kySaid(page).includes(said));
    expect(await asked()).toBe(1);

    // Nothing else changed: the 10:00 heartbeat must not treat ky's own post as news.
    await inside(name, (instance) => instance.looks.run("10:00"));
    expect(await asked()).toBe(1);

    // A real user message still wakes the next heartbeat.
    await page.say("Calling them now.");
    await page.until(() => !page.view().running);
    await inside(name, (instance) => instance.looks.run("12:00"));
    expect(await asked()).toBe(2);
    page.close();
  });
});

describe("a look's watches", () => {
  it("are gated automations every 15 minutes, two a look and five at once, deleted when their anticipation closes or Proactivity goes off", async () => {
    const name = crypto.randomUUID();
    const page = await browser(name);
    await connectExecutor(name);

    for (const pr of [1, 2, 3, 4, 5, 6]) await page.say(`tool anticipate {"action":"add","kind":"watch","text":"CI on PR ${pr}"}`);
    await page.say('tool anticipate {"action":"add","kind":"open_loop","text":"Call the bank"}');
    const ids = await inside(name, (instance) => instance.anticipations.open().map((row) => row.id));
    const [first = 0, second = 0, ...rest] = ids;
    const gate = 'answer "pending"';
    const watchRow = (id: number, extra: Readonly<Record<string, string>>) => look({ ref: `anticipation:${id}`, needed: "CI", current: "pending", action: "skip", ...extra });

    // The first has no gate and the last is no watch: neither is watched. The rest are, two a look, five at most.
    await page.say(
      [
        watchRow(first, { prompt: "Say how CI went." }),
        ...[second, ...rest].map((id) => watchRow(id, { gate, prompt: `Say how CI on #${id} went.` }))
      ].join(" ")
    );
    await page.until(() => !page.view().running);

    const watches = () =>
      inside(name, (_instance, state) =>
        state.storage.sql
          .exec<{ watch: number; title: string; prompt: string; cron: string; chat: string; gate: string; created_by: string; status: string }>(
            "SELECT watch, title, prompt, cron, chat, gate, created_by, status FROM ky_automations WHERE watch IS NOT NULL ORDER BY watch"
          )
          .toArray()
      );

    await inside(name, (instance) => instance.looks.run("08:00"));
    expect(await watches()).toEqual(
      [second, rest[0]].map((id) => ({ watch: id, title: `Watch: CI on PR ${ids.indexOf(id ?? 0) + 1}`, prompt: `Say how CI on #${id} went.`, cron: "*/15 * * * *", chat: ROOT_SESSION, gate, created_by: "ky", status: "active" }))
    );

    await inside(name, (instance) => instance.looks.run("13:00"));
    expect((await watches()).map((row) => row.watch)).toEqual([second, ...rest.slice(0, 3)]);
    await inside(name, (instance) => instance.looks.run("18:00"));
    await inside(name, (instance) => instance.looks.run("19:00"));
    expect((await watches()).map((row) => row.watch)).toEqual([second, ...rest.slice(0, 4)]);

    // Closing the anticipation deletes its watch at once, not at the next look.
    await page.say(`tool anticipate {"action":"close","id":${second},"outcome":"dismissed"}`);
    await until(async () => !(await watches()).some((row) => row.watch === second), "the closed anticipation's watch deleted");
    expect((await watches()).map((row) => row.watch)).toEqual(rest.slice(0, 4));

    expect(await page.send({ type: "set-proactivity", level: "off" })).toMatchObject({ type: "result" });
    await until(async () => (await watches()).length === 0, "every watch deleted while Proactivity is off");
    page.close();
  });

  /** A chat with `count` watch anticipations, each asked to be watched (and told, if `tell`) by a look row with a gate; their ids. */
  const watching = async (count: number, { prompt = "Say how CI went.", tell = false } = {}) => {
    const name = crypto.randomUUID();
    const page = await browser(name);
    await connectExecutor(name);

    for (let pr = 1; pr <= count; pr++) await page.say(`tool anticipate {"action":"add","kind":"watch","text":"CI on PR ${pr}"}`);
    const ids = await inside(name, (instance) => instance.anticipations.open().map((row) => row.id));
    await page.say(ids.map((id) => look({ ref: `anticipation:${id}`, needed: "CI", current: "pending", ...(tell ? { action: "tell", message: `CI on #${id} is pending.` } : { action: "skip" }), gate: 'answer "pending"', prompt })).join(" "));
    await page.until(() => !page.view().running);

    return { name, page, ids };
  };

  /** Each watch's automation id and anticipation, earliest anticipation first. */
  const watchIds = (name: string) =>
    inside(name, (_instance, state) => state.storage.sql.exec<{ id: string; watch: number }>("SELECT id, watch FROM ky_automations WHERE watch IS NOT NULL ORDER BY watch").toArray());

  it("are not booked when Proactivity goes off while a look runs, while the look finishes posting and books no next look", async () => {
    const { name, page } = await watching(1, { tell: true });
    const hoursAhead = 12 - new Date().getUTCHours();
    await inside(name, (instance) => instance.automations.setZone(hoursAhead === 0 ? "Etc/GMT" : `Etc/GMT${hoursAhead > 0 ? "-" : "+"}${Math.abs(hoursAhead)}`));
    expect(await page.send({ type: "set-looks", looks: ["06:00", "20:00"] })).toMatchObject({ type: "result" });
    const by = new Date(Date.now() + 60 * 60_000).toISOString();
    await page.say(look({ ref: "next", needed: "follow up", current: "waiting", action: "next", by, message: "Check again in an hour." }));
    await page.until(() => !page.view().running);
    const before = kySaid(page).length;

    await inside(name, async (instance) => {
      const running = instance.looks.run("06:00");
      instance.proactivity.set("off");
      await running;
    });
    expect(await watchIds(name)).toEqual([]);
    await page.until(() => kySaid(page).length === before + 1);
    expect(await inside(name, (instance) => instance.lookEvents.next())).toBeNull();
    expect(await inside(name, (instance) => instance.desk.view())).toMatchObject({ looks: [], next: null });
    page.close();
  });

  it("hides and clears a booked next look when Proactivity turns off", async () => {
    const name = crypto.randomUUID();
    const page = await browser(name);
    const hoursAhead = 12 - new Date().getUTCHours();
    await inside(name, (instance) => instance.automations.setZone(hoursAhead === 0 ? "Etc/GMT" : `Etc/GMT${hoursAhead > 0 ? "-" : "+"}${Math.abs(hoursAhead)}`));
    expect(await page.send({ type: "set-looks", looks: ["06:00", "20:00"] })).toMatchObject({ type: "result" });
    const by = new Date(Date.now() + 60 * 60_000).toISOString();
    await page.say(look({ ref: "next", needed: "follow up", current: "waiting", action: "next", by, message: "Check again in an hour." }));
    await page.until(() => !page.view().running);

    await inside(name, (instance) => instance.looks.run("06:00"));
    expect(await inside(name, (instance) => instance.desk.view().next)).not.toBeNull();

    expect(await page.send({ type: "set-proactivity", level: "off" })).toMatchObject({ type: "result" });
    expect(await inside(name, (instance) => instance.desk.view())).toMatchObject({ looks: [], next: null });
    await until(async () => (await booked(name)).length === 0, "all looks cancelled while off");
    expect(await inside(name, (instance) => instance.lookEvents.next())).toBeNull();
    page.close();
  });

  it("is not booked when its anticipation closes while its gate is checked", async () => {
    const { name, page, ids } = await watching(1);

    await inside(name, async (instance) => {
      const check = instance.automations.checkGate.bind(instance.automations);
      instance.automations.checkGate = async (code) => {
        const result = await check(code);
        instance.anticipations.close(ids[0] ?? 0, "done", "user");

        return result;
      };

      await instance.looks.run("08:00");
    });
    expect(await watchIds(name)).toEqual([]);
    page.close();
  });

  it("runs as a check-in: read only, with its report in the main chat", async () => {
    // The fake answers a check-in's run with what follows "What to look at:".
    const prompt = `What to look at:\ntool skill_manage ${JSON.stringify({ action: "create", name: "x", content: "y" })}`;
    const { name, page } = await watching(1, { prompt });
    await inside(name, (instance) => instance.looks.run("08:00"));
    const [watch] = await watchIds(name);

    await fire(name, watch?.id ?? "");
    await page.until(() => page.view().messages.some((message) => message.parts.some((part) => part.type === "text" && part.text.startsWith('[check-in "Watch: CI on PR 1"'))));
    const report = page.view().messages.flatMap((message) => message.parts.flatMap((part) => (part.type === "text" && part.text.startsWith("[check-in") ? [part.text] : [])));
    expect(report[0]).toContain("Tool call blocked: A check-in may only call executor_skills, executor_execute, browse.");
    page.close();
  });

  it("deleted by the user dismisses its anticipation, so no look books it again", async () => {
    const { name, page, ids } = await watching(1);
    await inside(name, (instance) => instance.looks.run("08:00"));
    const [watch] = await watchIds(name);

    await page.say(`tool automation {"action":"delete","id":"${watch?.id}"}`);
    await until(async () => (await inside(name, (instance) => instance.anticipations.open().length)) === 0, "the anticipation dismissed");
    expect(await inside(name, (instance) => instance.anticipations.get(ids[0] ?? 0).status)).toBe("dismissed");
    await inside(name, (instance) => instance.looks.run("13:00"));
    expect(await watchIds(name)).toEqual([]);
    page.close();
  });

  it("count toward five only while active, though a paused one still holds its anticipation", async () => {
    const { name, page, ids } = await watching(6);

    for (const time of ["08:00", "13:00", "18:00"]) await inside(name, (instance) => instance.looks.run(time));
    const five = await watchIds(name);
    expect(five.map((row) => row.watch)).toEqual(ids.slice(0, 5));

    // Paused as from Activity, so the chat the fake look reads still ends with its rows.
    await inside(name, (instance) => instance.automations.pause(five[0]?.id ?? ""));
    await inside(name, (instance) => instance.looks.run("13:00"));
    expect((await watchIds(name)).map((row) => row.watch)).toEqual(ids);
    page.close();
  });

  it("pauses active watches on Quiet and resumes them on leaving without touching user-paused watches", async () => {
    const { name, page } = await watching(3);
    await inside(name, (instance) => instance.looks.run("08:00"));
    const [first, second] = await watchIds(name);
    expect([first, second].every(Boolean)).toBe(true);

    // User pauses the second watch on their own.
    await inside(name, (instance) => instance.automations.pause(second?.id ?? ""));

    // Entering Quiet pauses the active watch and stops Quiet looks from booking new ones.
    expect(await page.send({ type: "set-pace", pace: "quiet" })).toMatchObject({ type: "result" });
    await until(
      async () => (await inside(name, (instance) => instance.automations.get(first?.id ?? "")?.status)) === "paused",
      "active watch paused on Quiet"
    );
    expect(await inside(name, (instance) => instance.automations.get(second?.id ?? "")?.status)).toBe("paused");
    expect(await inside(name, async (instance) => (await instance.automations.list(true)).find((row) => row.id === first?.id)?.next_run)).toBeNull();

    // A scheduled look while Quiet does not book the third watch.
    await inside(name, (instance) => instance.looks.run("13:00"));
    expect(await watchIds(name)).toHaveLength(2);

    // Leaving Quiet resumes the watch paused by Quiet at its next future slot, leaving the user-paused one paused.
    const leftAt = Date.now();
    expect(await page.send({ type: "set-pace", pace: "balanced" })).toMatchObject({ type: "result" });
    await until(
      async () => (await inside(name, (instance) => instance.automations.get(first?.id ?? "")?.status)) === "active",
      "quiet-paused watch resumed on leaving Quiet"
    );
    expect(await inside(name, (instance) => instance.automations.get(second?.id ?? "")?.status)).toBe("paused");
    const resumed = await inside(name, async (instance) => (await instance.automations.list(true)).find((row) => row.id === first?.id));
    expect(resumed?.next_run).toBeGreaterThan(leftAt);
    page.close();
  });

  it("leaves a watch archived while Quiet was pausing the one before it archived", async () => {
    const { name, page } = await watching(2);
    await inside(name, (instance) => instance.looks.run("08:00"));
    const ids = (await watchIds(name)).map((row) => row.id);
    expect(ids).toHaveLength(2);

    const statuses = await inside(name, async (instance) => {
      const { scheduler } = instance.automations;
      const cancel = scheduler.cancel.bind(scheduler);

      // Whichever is halted first, the other is archived meanwhile.
      scheduler.cancel = async (id) => {
        scheduler.cancel = cancel;
        const other = ids.find((each) => instance.automations.get(each)?.status === "active");
        await instance.automations.archive(other ?? "");

        return await cancel(id);
      };

      await instance.automations.pauseWatches();

      return ids.map((id) => instance.automations.get(id)?.status);
    });

    expect(new Set(statuses)).toEqual(new Set(["archived", "paused"]));
    page.close();
  });

  it("keeps every watch running when Quiet is chosen and left at once", async () => {
    const { name, page } = await watching(3);
    await inside(name, (instance) => instance.looks.run("08:00"));
    const ids = (await watchIds(name)).map((row) => row.id);
    expect(ids.length).toBeGreaterThan(1);

    await inside(name, async (instance) => {
      instance.proactivity.setPace("quiet");

      for (let turn = 0; turn < 3; turn++) await Promise.resolve();

      instance.proactivity.setPace("balanced");
      // Behind both changes, so they are done when it is.
      await instance.looks.retire();
    });

    const rows = await inside(name, async (instance) => (await instance.automations.list(true)).filter((row) => ids.includes(row.id)));
    expect(rows.map((row) => row.status)).toEqual(ids.map(() => "active"));
    expect(rows.every((row) => row.next_run !== null)).toBe(true);
    page.close();
  });
});

describe("a report delivered to a chat", () => {
  it("gets what ky knows recalled on its turn, as a message the user sends does", async () => {
    const name = crypto.randomUUID();
    const page = await browser(name);
    await page.say('tool memory_note {"text":"the user cycles to work every morning"}');

    await inside(name, (instance) =>
      instance.deliveries.deliver({ id: `report-${name}`, session: ROOT_SESSION, content: "Weather report: rain all morning, hard going for cycles", line: "Weather report", ref: "task:weather" })
    );
    await page.until(() => kySaid(page).some((text) => text.includes("Weather report")) && !page.view().running);

    const asked = await inside(name, (instance) => instance.boundary.asked.flatMap((users) => (users.at(-1)?.startsWith("Weather report") === true ? [users.at(-1)!] : [])));
    expect(asked.find((each) => each.includes("<recalled>"))).toContain("the user cycles to work every morning");
    page.close();
  });
});
