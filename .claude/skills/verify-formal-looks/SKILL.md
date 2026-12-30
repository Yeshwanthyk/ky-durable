---
name: verify-formal-looks
description: Model-check the Desk look loop (claim, release, restarts before or after posting, manual look ids, Proactivity off, next-look booking, Desk brief option picks via cardChat, and no-echo history seq) with TLA+/TLC, and rerun the linked property tests. Use after changing src/dreaming/events.ts (claim, waiting, release, ran, add), src/dreaming/looks.ts (looking guard, latestSeq/reads, post, retire, bookNext, look), src/dreaming/pace.ts (lookPrefix, shouldAsk, nextAt), src/automations/delivery.ts (enqueue), or Desk brief routing / #nextLook / arrived in src/server.ts.
---

# Verify the Desk look loop

Between look times, mail and webhooks ky triaged wait in `ky_look_events` for the next look (a scheduled look, a
manual "Check now", a heartbeat, a booked `next` look, or an event look). A look claims what waits, asks the model,
writes its Desk briefs, enqueues chat deliveries, and records `ky_look_runs` in one synchronous stretch before
flushing deliveries and pushes, then books the next look if Proactivity is still on. Meanwhile, dreams, routines,
and subagents can also post Desk briefs whose option picks must reach a chat the user can open.

This skill holds a TLA+ model of that loop (`Looks.tla`), its statechart (`chart.viz`), nine broken-variant configs
(`Break_*.cfg`), and linked property tests against the real stores.

## Scope

Sync commit: `f7dce6e6`.

| Model part (`Looks.tla`) | Code |
|---|---|
| `Arrive` | `src/server.ts` `arrived` → `LookEvents.add` (ignored while Proactivity is off; insert-or-ignore by id) |
| `DreamBrief` | `src/dreaming/briefs.ts` `briefExtension` (`desk_brief`) called from a dream, routine, or subagent (stores its hidden session) |
| `Start`: `looking` guard, `on` check, heartbeat trigger (`ClaimableSet # {}`), `Claimable` → `owner`, `took` | `src/dreaming/looks.ts` `run` (`looking` Ref and `level === "off"` check), `latestSeq` (excludes `ky.look`), `look` up to `ask`; `src/dreaming/events.ts` `waiting` and `claim` (`look IS NULL OR look NOT IN (SELECT look FROM ky_look_runs)`) |
| `Fail` | `src/dreaming/looks.ts` `look`: `Effect.onError` and `answer === undefined` call `events.release(id)` |
| `Answer` | `src/dreaming/looks.ts` `look`: `ask` returns; `events.ran` is NOT written yet |
| `Post` | `src/dreaming/looks.ts` `post` (`lookPrefix` gives each manual look its own run id, finishes posting even if Proactivity turned off mid-look, writes briefs + `deliveries.enqueue` + `events.ran` synchronously before async flushes/pushes), then `bookNext` (`awakeAt` requires `level !== "off"`) |
| `TurnOff` | `src/dreaming/proactivity.ts` `set("off")` → `src/dreaming/looks.ts` `retire` (clears `events.book(null)` and `automations.nextLookAt(null)`) and `src/server.ts` `#nextLook` / `desk.view()` |
| `PickBrief` | `src/server.ts` `desk.act` → `#deliverBriefChoice` (routes through `this.cardChat(brief.session ?? ROOT_SESSION)`, while `desk.view()` hides `Open chat` for non-chat sessions) |
| `Crash` | Durable Object eviction while a look awaits `ask` or before `post`'s synchronous writes: memory (`looking`) resets, SQLite stays |

Also in scope: a second caller of `claim`, anything that clears `looking` early, anything that writes `ky_look_runs`
before `post`'s SQLite writes, or anything that counts `ky.look` posts in `Looks.reads`.

## Properties

- **ShownOnce**: no mail reaches two posts. *Harm:* the user is told about the same update twice.
- **NoneStranded**: every mail that arrived and was not shown is held by a live run or claimable by the next look
  (including after a crash between `Answer` and `Post`, or after turning Proactivity off mid-look, or on a second
  manual look on the same day). *Harm:* an update silently lost.
- **NoNextWhenOff**: while Proactivity is off, no `next` look is booked or shown. *Harm:* Desk promises a next look
  that will never run.
- **AnswerSeen**: choosing an option on any Desk brief (from a look, dream, routine, or subagent) reaches a chat the
  user can open. *Harm:* the user's answer goes into a hidden conversation.
- **NoEcho**: a heartbeat never wakes on a look's own `ky.look` post with nothing else waiting. *Harm:* ky burns its
  extra-look budget reacting to its own words.

A pass covers two looks (`manual` and `beat`) with two runs each, two mails, and one eviction at any point of a run
(`Looks.cfg`, 11,696 distinct states, depth 18). **Not covered:** budget arithmetic and waking windows
(`test/invariants/pace.test.ts`), watch pause/resume on Quiet (`test/invariants/quiet-watches.test.ts`), delivery
retries (`test/invariants/delivery.test.ts`), and more than one Durable Object instance (ky has one).

## Run

From the repo root (about 3s for the check, 1s for the tests; needs Java 11+; `tlc_chart.py` fetches
`tla2tools.jar` 1.7.4 once and pins it by sha256):

```
.claude/skills/verify-formal-looks/run.sh          # every rule, the chart comparison, then the linked tests
.claude/skills/verify-formal-looks/run.sh breaks   # each Break_*.cfg must fail (about 15s)
```

`tlc_chart.py` is version `tlc_chart 3 (TLC 1.7.4)`.

## Chart

`chart.viz` holds the intended stories: `look` (normal look posts once), `retry` (model fails or restarts, next look
shows once), `postCrash` (eviction after model answers and before posts are written, next look shows once), and
`pick` (brief posted to Desk and option pick heard in an openable chat). The run writes `chart.checked.viz`.
Baseline: all four stories work, all five harm nodes (`twice`, `stranded`, `nextOff`, `hidden`, `echo`) are never
reached, and no step is undrawn.

## Linked tests

- `test/invariants/look-events.test.ts` runs the real `LookEvents` over `node:sqlite` with the model's claim/ran/crash
  actions (including crashes after `answer` and before `post`, and `waiting()` sweeping crashed runs).
- `test/invariants/pace.test.ts` checks `shouldAsk`, `heartbeats`, `budgetOf`, `nextAt`, `fingerprint`, and
  `lookPrefix` (unique manual look ids, stable on replay).
- `test/invariants/quiet-watches.test.ts` checks watches pausing on Quiet and resuming at their next normal slot.
- `src/tests/looks.test.ts` and `src/tests/briefs.test.ts` run the real `PiAgent` Durable Object for manual look ids,
  Proactivity off mid-look, cut-off before posting, `ky.look` no-echo, Quiet watches, and `cardChat` brief routing.

## Break variants (`run.sh breaks`)

| Variant | Breaks | What it simulates |
|---|---|---|
| `Break_claimAny.cfg` | `ShownOnce` | `claim` drops its `WHERE` clause |
| `Break_noGuard.cfg` | `ShownOnce` | `Looks.run` drops the `looking` guard |
| `Break_noSweep.cfg` | `NoneStranded` | `claim` takes only `look IS NULL` |
| `Break_ranEarly.cfg` | `NoneStranded` | `events.ran` written before `post` |
| `Break_dropOff.cfg` | `NoneStranded` | `post` returns early when Proactivity goes off mid-look |
| `Break_manualId.cfg` | `NoneStranded` | manual looks share `look:<date>:manual` |
| `Break_bookWhenOff.cfg` | `NoNextWhenOff` | `next` look booked or kept while Proactivity is off |
| `Break_hiddenChat.cfg` | `AnswerSeen` | brief pick sent to `brief.session` instead of `cardChat` |
| `Break_echo.cfg` | `NoEcho` | `ky.look` posts counted in `Looks.reads` |

## Update

When a change alters this flow on purpose:

1. Change `Looks.tla` from the code in the same change, keeping the Scope table in sync.
2. Change `chart.viz` if the stories change, then run `run.sh` until every story works.
3. Run `run.sh breaks`, adding a `Break_*.cfg` for any new property.
4. Move the sync commit only after all of that passes.

## Known findings

- **An event look that fires during another look is skipped** (liveness, not checked). `run` returns while `looking`
  is set, and the mail waits for the next heartbeat or look time. Quiet pace books no heartbeats.
