import { ROOT_SESSION } from "agents/harness/pi";
import { describe, expect, it } from "vitest";
import type { BriefView } from "../dreaming/contract";
import type { LookRow } from "../dreaming/decide";
import { browser, inside, until } from "./drive";

const look = (row: LookRow) => `look> ${JSON.stringify(row)}`;

describe("Desk briefs", () => {
  it("posts structured briefs from a look, broadcasts live to Desk, and handles 1-tap picks into chat", async () => {
    const name = crypto.randomUUID();
    const page = await browser(name);

    await page.say('tool anticipate {"action":"add","kind":"open_loop","text":"Maya wants 30 minutes this week"}');
    const [loop] = await inside(name, (instance) => instance.anticipations.open().map((row) => row.id));
    const ref = `anticipation:${loop}`;

    await page.say(
      look({
        ref,
        needed: "pick a time with Maya",
        current: "3 free times",
        action: "brief",
        kind: "decision",
        label: "Invite",
        title: "Maya Chen-Whitfield",
        subtitle: "wants 30 minutes this week",
        cta: "Pick a time with Maya",
        facts: [{ label: "Duration", value: "30 min" }],
        options: [
          { label: "Tue 10:00", detail: "Tue 1 Dec", reply: "Send Tue 10:00 invite to Maya." },
          { label: "Wed 2:30 PM", detail: "Wed 2 Dec", reply: "Send Wed 2:30 PM invite to Maya." }
        ],
        message: "Maya wants 30 minutes this week."
      })
    );
    await page.until(() => !page.view().running);

    await inside(name, (instance) => instance.looks.run("08:00"));

    const deskRes = await page.send({ type: "desk" });
    expect(deskRes).toMatchObject({ type: "result" });
    const briefs = await inside(name, (instance) => instance.briefs.list(0));
    expect(briefs).toHaveLength(1);
    const [brief] = briefs;
    expect(brief).toMatchObject({
      kind: "decision",
      label: "Invite",
      title: "Maya Chen-Whitfield",
      status: "open"
    });

    // Picking an option marks the brief done and submits the reply into the chat.
    const acted = await page.send({
      type: "brief-act",
      brief: brief?.id ?? "",
      action: "pick",
      choice: "Tue 10:00",
      reply: "Send Tue 10:00 invite to Maya."
    });

    expect(acted).toMatchObject({ type: "result" });

    expect(await inside(name, (instance) => instance.briefs.get(brief?.id ?? ""))).toMatchObject({
      status: "done",
      answer: "Tue 10:00"
    });

    // A second tab with the old card cannot overwrite an answer already sent to chat.
    expect(
      await page.send({
        type: "brief-act",
        brief: brief?.id ?? "",
        action: "pick",
        choice: "Wed 2:30 PM",
        reply: "Send Wed 2:30 PM invite to Maya."
      })
    ).toMatchObject({ type: "result", result: { refused: "That brief was already handled, so this answer wasn't sent." } });
    expect(await inside(name, (instance) => instance.briefs.get(brief?.id ?? ""))).toMatchObject({
      status: "done",
      answer: "Tue 10:00"
    });

    page.close();
  });

  it("lets ky post a structured brief via the desk_brief tool", async () => {
    const name = crypto.randomUUID();
    const page = await browser(name);

    await page.say(
      'tool desk_brief {"kind":"summary","title":"A lease, an invoice and a deck","subtitle":"Nothing to sign or pay","items":[{"title":"Invoice 2291","detail":"$86.40 autopay Thu","meta":"Thu"}]}'
    );
    await page.until(() => !page.view().running);

    const briefs = await inside(name, (instance) => instance.briefs.list(0));
    expect(briefs).toHaveLength(1);
    expect(briefs[0]).toMatchObject({
      kind: "summary",
      title: "A lease, an invoice and a deck",
      status: "open"
    });
    expect(briefs[0]?.items).toHaveLength(1);
    page.close();
  });

  it("gives each desk_brief a ref of its own and keeps it as shown, as a look's brief is", async () => {
    const name = crypto.randomUUID();
    const page = await browser(name);

    for (const title of ["The lease", "The deck"]) {
      await page.say(`tool desk_brief ${JSON.stringify({ kind: "alert", title })}`);
      await page.until(() => !page.view().running);
    }

    const briefs = await inside(name, (instance) => instance.briefs.list(0));
    expect(new Set(briefs.map((brief) => brief.ref)).size).toBe(2);

    const shown = await inside(name, (_instance, state) => state.storage.sql.exec("SELECT kind, ref, item, text FROM ky_surfaced WHERE item LIKE 'brief:%' ORDER BY id").toArray());
    expect(shown).toEqual(briefs.toReversed().map((brief) => ({ kind: "look", ref: brief.ref, item: brief.id, text: brief.title })));
    page.close();
  });

  it("keeps a Desk rating and a Done with the verdicts on ky's posts, where the next look reads them", async () => {
    const name = crypto.randomUUID();
    const page = await browser(name);

    for (const title of ["The lease", "The deck"]) {
      await page.say(`tool desk_brief ${JSON.stringify({ kind: "alert", title })}`);
      await page.until(() => !page.view().running);
    }

    const [deck = "", lease = ""] = await inside(name, (instance) => instance.briefs.list(0).map((brief) => brief.id));
    const rated = await page.send({ type: "brief-rate", brief: lease, verdict: "noise", note: "I signed it" });
    expect(rated).toMatchObject({ type: "result", result: { briefs: [{ title: "The deck", verdict: null, reason: null }, { title: "The lease", verdict: "noise", reason: "I signed it" }] } });
    await page.send({ type: "brief-act", brief: deck, action: "done" });

    // Settings and the chat count the rating; a Done is no rating.
    expect(await page.send({ type: "post-verdicts" })).toMatchObject({ type: "result", result: { verdicts: [{ item: lease, text: "The lease", verdict: "not-useful", reason: "I signed it" }], judged: 1 } });

    await inside(name, (instance) => instance.looks.run("08:00"));
    const prompt = await inside(name, (instance) => instance.boundary.asked.flatMap((users) => users.at(-1) ?? []).find((text) => text.startsWith("[look]")) ?? "");
    expect(prompt).toContain(`- 👎 not useful: "The lease" (${lease}, `);
    expect(prompt).toContain("): I signed it");
    expect(prompt).toContain(`- ✓ done: "The deck" (${deck}, `);

    // The same rating given in the chat reaches the Desk.
    await page.send({ type: "post-verdict", verdict: { item: lease, verdict: "useful" } });
    expect(await page.send({ type: "desk" })).toMatchObject({ type: "result", result: { briefs: [{ title: "The lease", verdict: "useful" }, { title: "The deck", verdict: null }] } });
    page.close();
  });

  it("changes and takes back a rating or a Done, but never an option that went to the chat", async () => {
    const name = crypto.randomUUID();
    const page = await browser(name);
    await page.say(`tool desk_brief ${JSON.stringify({ kind: "decision", title: "The lease", options: [{ label: "Sign", reply: "Sign it." }] })}`);
    await page.until(() => !page.view().running);
    const [lease] = await inside(name, (instance) => instance.briefs.list(0));
    const id = lease?.id ?? "";
    const desk = (more: Partial<BriefView>) => ({ type: "result", result: { briefs: [{ id, ...more }] } });
    const kept = () => inside(name, (_instance, state) => state.storage.sql.exec("SELECT verdict FROM ky_post_verdicts").toArray());

    expect(await page.send({ type: "brief-rate", brief: id, verdict: "noise" })).toMatchObject(desk({ verdict: "noise" }));
    expect(await page.send({ type: "brief-rate", brief: id, verdict: "useful" })).toMatchObject(desk({ verdict: "useful" }));
    expect(await page.send({ type: "brief-rate", brief: id, verdict: null })).toMatchObject(desk({ verdict: null }));
    expect(await kept()).toEqual([]);

    // Done, rated and unrated: the Done still counts, until it is taken back too.
    await page.send({ type: "brief-act", brief: id, action: "done" });
    await page.send({ type: "brief-rate", brief: id, verdict: "useful" });
    expect(await page.send({ type: "brief-rate", brief: id, verdict: null })).toMatchObject(desk({ status: "done", verdict: null }));
    expect(await kept()).toEqual([{ verdict: "done" }]);
    expect(await page.send({ type: "brief-act", brief: id, action: "undo" })).toMatchObject(desk({ status: "open", answer: null }));
    expect(await kept()).toEqual([]);

    await page.send({ type: "brief-act", brief: id, action: "pick", choice: "Sign", reply: "Sign it." });
    expect(await page.send({ type: "brief-act", brief: id, action: "undo" })).toMatchObject({ type: "result", result: { refused: "That answer was already sent." } });
    expect(await page.send({ type: "desk" })).toMatchObject(desk({ status: "done", answer: "Sign" }));
    page.close();
  });

  it("routes option picks from a hidden session through cardChat and hides Open chat for non-chats", async () => {
    const name = crypto.randomUUID();
    const page = await browser(name);

    const hidden = await inside(name, async (instance) => {
      const { id } = await instance.harness.sessions.create();
      instance.briefs.post({
        id: "brief:dream:1",
        ref: "dream:1",
        session: id,
        kind: "decision",
        title: "Dream finding",
        subtitle: "Pick what to do",
        options: [{ label: "Go ahead", reply: "Carry out the dream finding." }]
      });

      return id;
    });

    // The Desk view drops non-chat sessions so Open chat is hidden.
    const view = await inside(name, (instance) => instance.desk.view());
    expect(view.briefs.find((brief) => brief.id === "brief:dream:1")?.session).toBeNull();

    // Choosing an option delivers to main (via cardChat), not to the hidden dream session.
    expect(
      await page.send({
        type: "brief-act",
        brief: "brief:dream:1",
        action: "pick",
        choice: "Go ahead",
        reply: "Carry out the dream finding."
      })
    ).toMatchObject({ type: "result" });

    const deliveries = await inside(name, (_instance, state) =>
      state.storage.sql.exec<{ session: string; content: string }>("SELECT session, content FROM ky_deliveries WHERE id LIKE 'brief-act:brief:dream:1:%'").toArray()
    );

    expect(deliveries).toHaveLength(1);
    expect(deliveries[0]?.session).toBe(ROOT_SESSION);
    expect(deliveries[0]?.session).not.toBe(hidden);

    // The choice is the user's own words, not ky's news: nothing is shown as posted, so no push goes out about it.
    await until(
      () => inside(name, (_instance, state) => state.storage.sql.exec("SELECT 1 FROM ky_deliveries WHERE id LIKE 'brief-act:%' AND state = 'chat'").toArray().length === 1),
      "the choice in the chat"
    );
    expect(await inside(name, (_instance, state) => state.storage.sql.exec("SELECT item FROM ky_surfaced WHERE item LIKE 'brief-act:%'").toArray())).toEqual([]);
    page.close();
  });

  it("tells the chat which work map item a typed answer is about", async () => {
    const name = crypto.randomUUID();
    const page = await browser(name);
    await page.say('tool work_map {"action":"add","title":"Interview"}');
    await page.until(() => !page.view().running);

    const item = await inside(name, (instance) => {
      const id = instance.map.open()[0]?.id ?? 0;
      instance.briefs.post({ id: "ask", ref: `map:${id}`, kind: "decision", title: "When is the second round?" });

      return id;
    });

    expect(await page.send({ type: "brief-act", brief: "ask", action: "pick", reply: "Thursday at 2" })).toMatchObject({ type: "result" });

    const [sent] = await inside(name, (_instance, state) => state.storage.sql.exec<{ content: string }>("SELECT content FROM ky_deliveries WHERE id LIKE 'brief-act:ask:%'").toArray());

    expect(sent?.content).toContain(`[Desk brief "When is the second round?", about map:${item} "Interview"] Thursday at 2`);
    page.close();
  });

  it("takes an unanswered question off the Desk with the item it asks about, and puts it back with it", async () => {
    const name = crypto.randomUUID();
    const page = await browser(name);
    await page.say('tool work_map {"action":"add","title":"Interview"}');
    await page.until(() => !page.view().running);

    const item = await inside(name, (instance) => {
      const id = instance.map.open()[0]?.id ?? 0;
      instance.briefs.post({ id: "ask", ref: `map:${id}`, kind: "decision", title: "When is the second round?" });

      return id;
    });

    expect(await page.send({ type: "track-item", item, action: "clear" })).toMatchObject({ type: "result", result: { map: [], briefs: [] } });
    expect(await page.send({ type: "track-item", item, action: "undo" })).toMatchObject({ type: "result", result: { map: [{ id: item }], briefs: [{ id: "ask", status: "open" }] } });
    page.close();
  });
});
