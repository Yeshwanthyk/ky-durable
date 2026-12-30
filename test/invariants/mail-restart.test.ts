import fc from "fast-check";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MailBox, type MailDesk, mailRecover, receive } from "../../src/mail/wiring";
import { budget } from "../parity/kit";
import { storageOf } from "../parity/skills/storage";

/** Mail through restarts: whatever step ky is cut off at, every chat a mail is for hears of it once. */

const START = Date.UTC(2026, 0, 1);

const MINUTE = 60_000;

const never = () => new Promise<never>(() => undefined);

const settle = async () => {
  for (let i = 0; i < 30; i++) await new Promise((resolve) => setImmediate(resolve));
};

/** One database under a ky that dies at each of `cuts`, counted in steps outside it. A chat takes a request id once. */
function world(summaries: ReadonlyArray<string | undefined>, cuts: readonly number[]) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
  const db = new DatabaseSync(":memory:");
  const heard: Array<{ readonly chat: string; readonly request: string }> = [];
  const left = [...cuts];
  let step = 0;
  let reads = 0;

  const start = (): MailDesk => {
    let dead = false;

    const point = async () => {
      step++;

      if (left[0] === step) {
        left.shift();
        dead = true;
      }

      if (dead) await never();
    };

    return {
      box: new MailBox(storageOf(db)),
      // SAFETY: nothing here sends mail, the only use of the boundary.
      boundary: undefined as never,
      limits: { dailySends: 50, hourlyTriages: 2 },
      owners: () => [],
      tell: async (session, _content, request) => {
        await point();
        const chat = session ?? "1";

        if (!heard.some((each) => each.chat === chat && each.request === request)) heard.push({ chat, request });
        await point();
      },
      triage: async (_mail, _content, started) => {
        started(String(100 + reads));
        const summary = summaries[Math.min(reads++, summaries.length - 1)];
        await point();

        return summary;
      }
    };
  };

  return {
    db,
    heard,
    start,
    states: () => db.prepare("SELECT state FROM ky_mail ORDER BY at").all().map((row) => row.state)
  };
}

describe("a mail cut off by restarts", () => {
  afterEach(() => vi.useRealTimers());

  it("reaches each chat that waited when it came exactly once, though the waits run out meanwhile", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uniqueArray(fc.constantFrom("1", "2", "3"), { maxLength: 3 }),
        fc.uniqueArray(fc.integer({ min: 1, max: 12 }), { maxLength: 3 }).map((cuts) => cuts.sort((a, b) => a - b)),
        fc.constantFrom(0, 10),
        fc.array(fc.constantFrom("code 4821", "other words", undefined), { minLength: 1, maxLength: 4 }),
        async (waits, cuts, gap, summaries) => {
          const ky = world(summaries, cuts);
          const first = ky.start();

          for (const chat of waits) ky.db.prepare("INSERT INTO ky_mail_expect VALUES (?, 'a@b.test', ?)").run(chat, START + 5 * MINUTE);
          void receive(first, { messageId: "<m>", answers: [], to: "ky@mail.test", from: "a@b.test", fromName: "", subject: "Code", text: "4821", at: START });
          await settle();

          for (let i = 0; i <= cuts.length; i++) {
            vi.setSystemTime(Date.now() + gap * MINUTE);
            void mailRecover(ky.start());
            await settle();
          }

          expect(ky.heard.map((each) => each.chat).sort()).toEqual(waits.length === 0 ? ["1"] : [...waits].sort());
          expect(ky.states()).toEqual(["triaged"]);
        }
      ),
      { numRuns: budget().numRuns * 8, seed: budget().seed }
    );
  });

  it("still says a mail cut off while sending may have gone, when it is cut off again before saying so", async () => {
    for (const cut of [1, 2, 3, 4]) {
      const ky = world([], [cut]);
      const first = ky.start();
      const insert = ky.db.prepare("INSERT INTO ky_mail (id, direction, party, subject, body, state, session, at) VALUES (?, 'out', 'x@y.test', ?, 'b', 'sending', '2', ?)");
      insert.run("o1", "one", START);
      insert.run("o2", "two", START + 1);
      void mailRecover(first);
      await settle();
      await mailRecover(ky.start());

      expect(ky.heard.map((each) => each.request)).toEqual(["mail-cut:o1", "mail-cut:o2"]);
      expect(ky.states()).toEqual(["failed", "failed"]);
    }
  });
});
