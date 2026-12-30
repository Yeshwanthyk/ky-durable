---- MODULE Looks ----
\* The Desk look loop as ky's code runs it: claim, release, restart, manual look ids, Proactivity off, next-look
\* booking, Desk briefs and option picks through cardChat, and no-echo history seq.
\* Code: src/dreaming/looks.ts, src/dreaming/events.ts, src/dreaming/pace.ts, src/server.ts.
\* `ui` is the chart variable: each look's node on chart.viz.
EXTENDS Naturals, FiniteSets

CONSTANTS Looks,      \* looks that can fire: manual ("Check now", trigger "look") and beat (heartbeat)
          Mails,      \* updates / mails that can arrive or come from a dream brief
          MaxRuns,    \* runs each look may make
          MaxCrashes, \* times the Durable Object may be evicted
          Break       \* "none", or a scratch break the check must catch (see the Break_*.cfg files)

Runs == Looks \X (1..MaxRuns)

\* An event no look holds: not arrived yet, or waiting (ky_look_events.look IS NULL). Tuples like a run's id.
Absent == <<"absent", 0>>
Waiting == <<"waiting", 0>>

VARIABLES
  ui,         \* look -> "idle" | "asking" | "posting"
  looking,    \* the in-memory `looking` Ref in Looks.run; an eviction resets it
  runs,       \* look -> how many runs it started (each run's id is `look-<uuid>`: here <<look, n>>)
  owner,      \* mail -> Absent | Waiting | the run that claimed it (ky_look_events.look)
  ran,        \* runs recorded in ky_look_runs
  took,       \* look -> the mail its current run's claim returned: what `ask` put in the digest ("Arrived since")
  shown,      \* mail -> how many posts it reached
  on,         \* Proactivity level: TRUE ("on") or FALSE ("off")
  nextBooked, \* whether ky has a `next` look booked in ky_look_next / scheduler
  manualUsed, \* whether a manual look already posted today (tests FixIds)
  brief,      \* mail -> "none" | "desk" | "heard" | "hidden" (Desk brief & option pick delivery)
  origin,     \* mail -> "look" | "dream" (dream/routine/subagent brief stores its hidden session)
  moved,      \* whether a look's own ky.look post was counted as history change (only under Break = "echo")
  echo,       \* whether a heartbeat asked the model with nothing waiting because of ky's own post
  crashes

vars == <<ui, looking, runs, owner, ran, took, shown, on, nextBooked, manualUsed, brief, origin, moved, echo, crashes>>

Init == /\ ui = [l \in Looks |-> "idle"]
        /\ looking = FALSE
        /\ runs = [l \in Looks |-> 0]
        /\ owner = [m \in Mails |-> Absent]
        /\ ran = {}
        /\ took = [l \in Looks |-> {}]
        /\ shown = [m \in Mails |-> 0]
        /\ on = TRUE
        /\ nextBooked = FALSE
        /\ manualUsed = FALSE
        /\ brief = [m \in Mails |-> "none"]
        /\ origin = [m \in Mails |-> "look"]
        /\ moved = FALSE
        /\ echo = FALSE
        /\ crashes = 0

Current(l) == <<l, runs[l]>>

Live(r) == ui[r[1]] # "idle" /\ runs[r[1]] = r[2]

\* #triageMail -> arrived -> LookEvents.add: insert-or-ignore by `mail:<id>`, ignored while Proactivity is off.
Arrive(m) == /\ owner[m] = Absent /\ brief[m] = "none" /\ on
             /\ owner' = [owner EXCEPT ![m] = Waiting]
             /\ UNCHANGED <<ui, looking, runs, ran, took, shown, on, nextBooked, manualUsed, brief, origin, moved, echo, crashes>>

\* desk_brief called from a dream, routine or subagent: stored with that hidden session.
DreamBrief(m) == /\ owner[m] = Absent /\ brief[m] = "none" /\ on
                 /\ brief' = [brief EXCEPT ![m] = "desk"]
                 /\ origin' = [origin EXCEPT ![m] = "dream"]
                 /\ UNCHANGED <<ui, looking, runs, owner, ran, took, shown, on, nextBooked, manualUsed, moved, echo, crashes>>

\* What `events.claim` (and `events.waiting`) take: waiting (look IS NULL), or held by a run with no ky_look_runs row.
\* It does not ask whether that run is still going: the `looking` guard in Start is what makes such a run a dead one.
Claimable(m) == \/ owner[m] = Waiting
                \/ Break # "noSweep" /\ owner[m] \in Runs /\ owner[m] \notin ran
                \/ Break = "claimAny" /\ owner[m] \in Runs

ClaimableSet == {m \in Mails : Claimable(m)}

\* Looks.run: skip while `looking` or Proactivity is off, set `looking`, then `look` up to `ask` synchronously.
\* A manual look ("look" trigger) always asks; a heartbeat ("beat") asks only when mail waits (or ky's post echoed).
Start(l) == /\ ui[l] = "idle" /\ runs[l] < MaxRuns /\ on
            /\ (~looking \/ Break = "noGuard")
            /\ (l = "manual" \/ ClaimableSet # {} \/ (moved /\ Break = "echo"))
            /\ looking' = TRUE
            /\ runs' = [runs EXCEPT ![l] = @ + 1]
            /\ owner' = [m \in Mails |-> IF Claimable(m) THEN <<l, runs[l] + 1>> ELSE owner[m]]
            /\ took' = [took EXCEPT ![l] = ClaimableSet]
            /\ moved' = FALSE
            /\ echo' = (echo \/ (l = "beat" /\ ClaimableSet = {}))
            /\ ui' = [ui EXCEPT ![l] = "asking"]
            /\ UNCHANGED <<ran, shown, on, nextBooked, manualUsed, brief, origin, crashes>>

\* `ask` fails or answers nothing: Effect.onError / the undefined branch call `events.release(id)`.
Fail(l) == /\ ui[l] = "asking"
           /\ owner' = IF Break = "noRelease" THEN owner
                       ELSE [m \in Mails |-> IF owner[m] = Current(l) THEN Waiting ELSE owner[m]]
           /\ ui' = [ui EXCEPT ![l] = "idle"]
           /\ looking' = FALSE
           /\ UNCHANGED <<runs, ran, took, shown, on, nextBooked, manualUsed, brief, origin, moved, echo, crashes>>

\* The model answered: enter `posting`. Under the fixed code, `events.ran` is NOT written yet (only under Break = "ranEarly").
Answer(l) == /\ ui[l] = "asking"
             /\ ran' = IF Break = "ranEarly" THEN ran \cup {Current(l)} ELSE ran
             /\ ui' = [ui EXCEPT ![l] = "posting"]
             /\ UNCHANGED <<looking, runs, owner, took, shown, on, nextBooked, manualUsed, brief, origin, moved, echo, crashes>>

\* `post` writes every brief, enqueues every delivery, and records `events.ran` in one synchronous stretch, then
\* books the next look only while Proactivity is on. Under the fixed code nothing is dropped when Proactivity turned
\* off mid-look, manual looks each get their own id, and ky.look posts do not raise the history seq.
Drops(l) == \/ (~on /\ Break = "dropOff")
            \/ (l = "manual" /\ manualUsed /\ Break = "manualId")

Post(l) == /\ ui[l] = "posting"
           /\ ran' = ran \cup {Current(l)}
           /\ shown' = [m \in Mails |-> IF m \in took[l] /\ ~Drops(l) THEN shown[m] + 1 ELSE shown[m]]
           /\ brief' = [m \in Mails |-> IF m \in took[l] /\ ~Drops(l) THEN "desk" ELSE brief[m]]
           /\ manualUsed' = (manualUsed \/ (l = "manual" /\ took[l] # {} /\ ~Drops(l)))
           /\ nextBooked' = (nextBooked \/ on \/ Break = "bookWhenOff")
           /\ moved' = (moved \/ (took[l] # {} /\ ~Drops(l) /\ Break = "echo"))
           /\ ui' = [ui EXCEPT ![l] = "idle"]
           /\ looking' = FALSE
           /\ UNCHANGED <<runs, owner, took, on, origin, echo, crashes>>

\* User turns Proactivity off: `retire` clears any booked next look (unless Break = "bookWhenOff").
TurnOff == /\ on
           /\ on' = FALSE
           /\ nextBooked' = IF Break = "bookWhenOff" THEN nextBooked ELSE FALSE
           /\ UNCHANGED <<ui, looking, runs, owner, ran, took, shown, manualUsed, brief, origin, moved, echo, crashes>>

\* User chooses an option on a Desk brief: server.ts #deliverBriefChoice routes through cardChat (unless Break = "hiddenChat").
PickBrief(m) == /\ brief[m] = "desk"
                /\ brief' = [brief EXCEPT ![m] = IF origin[m] = "look" \/ Break # "hiddenChat" THEN "heard" ELSE "hidden"]
                /\ UNCHANGED <<ui, looking, runs, owner, ran, took, shown, on, nextBooked, manualUsed, origin, moved, echo, crashes>>

\* Durable Object eviction while a look awaits the model or post: memory (`looking`) resets, SQLite stays.
Crash == /\ crashes < MaxCrashes
         /\ \E l \in Looks : ui[l] # "idle"
         /\ ui' = [l \in Looks |-> "idle"]
         /\ looking' = FALSE
         /\ crashes' = crashes + 1
         /\ UNCHANGED <<runs, owner, ran, took, shown, on, nextBooked, manualUsed, brief, origin, moved, echo>>

AllIdle == \A l \in Looks : ui[l] = "idle"

Done == /\ AllIdle
        /\ (\A l \in Looks : runs[l] = MaxRuns) \/ ~on
        /\ \A m \in Mails : brief[m] # "desk"
        /\ UNCHANGED vars

Next == \/ \E m \in Mails : Arrive(m) \/ DreamBrief(m) \/ PickBrief(m)
        \/ \E l \in Looks : Start(l) \/ Fail(l) \/ Answer(l) \/ Post(l)
        \/ TurnOff
        \/ Crash
        \/ Done

\* Harm: the same mail is put in front of the user twice.
ShownOnce == \A m \in Mails : shown[m] <= 1

\* Harm: a mail no look will ever show. Because `events.ran` is written atomically with the posts, even an eviction
\* after Answer and before Post leaves the mail claimable by the next look: no `owner[m] \in ran` escape hatch.
NoneStranded == \A m \in Mails :
                  (owner[m] # Absent /\ shown[m] = 0)
                    => \/ (owner[m] \in Runs /\ Live(owner[m]))
                       \/ Claimable(m)

\* Harm: Desk shows or keeps a booked next look while Proactivity is off.
NoNextWhenOff == ~on => ~nextBooked

\* Harm: choosing an option on a Desk brief sends it to a hidden dream/routine/subagent session.
AnswerSeen == \A m \in Mails : brief[m] # "hidden"

\* Harm: a heartbeat wakes on a look's own ky.look post with nothing else waiting.
NoEcho == ~echo

\* Story targets for chart.viz.
AllShownOnce == \A m \in Mails : owner[m] # Absent => shown[m] = 1
SomeHeard == \E m \in Mails : brief[m] = "heard"
====
