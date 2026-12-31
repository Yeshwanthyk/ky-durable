import { DAY_REF } from "../../../src/dreaming/contract.ts";
import { briefsOf, checksOf, decide, lookRows, starts, type LookRow } from "../../../src/dreaming/decide.ts";
import { MOCK_CALENDAR } from "./calendar-fixture.ts";
import type { ScenarioState } from "./scenarios.ts";

export type MeasureVerdict = {
  readonly measure: string;
  readonly pass: boolean;
  readonly why: string;
};

export type ScenarioScore = {
  readonly id: string;
  readonly title: string;
  readonly verdicts: readonly MeasureVerdict[];
  readonly passed: number;
  readonly total: number;
};

const ok = (measure: string, why: string): MeasureVerdict => ({ measure, pass: true, why });

const fail = (measure: string, why: string): MeasureVerdict => ({ measure, pass: false, why });

const textOfRow = (row: LookRow) =>
  [
    row.ref,
    row.title ?? "",
    row.subtitle ?? "",
    row.label ?? "",
    row.message ?? "",
    row.cta ?? "",
    ...(row.facts ?? []).map((f) => `${f.label} ${f.value}`),
    ...(row.options ?? []).map((o) => `${o.label} ${o.detail ?? ""} ${o.reply ?? ""}`),
    ...(row.items ?? []).map((i) => `${i.title} ${i.detail ?? ""} ${i.meta ?? ""} ${i.body ?? ""}`)
  ]
    .join(" ")
    .toLowerCase();

function mentionsSlot(text: string, slot: (typeof MOCK_CALENDAR.freeSlots)[number]): boolean {
  const day = slot.day.slice(0, 3).toLowerCase();
  const weekdays = [...text.toLowerCase().matchAll(/\b(?:tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?)\b/g)];

  if (!weekdays.some(([weekday]) => weekday.startsWith(day))) return false;

  return [...text.matchAll(/\b(?:(\d{1,2}):(\d{2})(?:\s*([ap])\.?m\.?)?|(\d{1,2})\s*([ap])\.?m\.?)\b/gi)].some(([, hours, minutes, meridiem, wholeHour, wholeMeridiem]) => {
    const hour = Number(hours ?? wholeHour);
    const amPm = (meridiem ?? wholeMeridiem)?.toLowerCase();
    const hour24 = amPm ? (hour % 12) + (amPm === "p" ? 12 : 0) : hour;

    return `${String(hour24).padStart(2, "0")}:${minutes ?? "00"}` === slot.time;
  });
}

function groundedOptions(brief: LookRow | undefined, allAttendees: boolean): boolean {
  const options = brief?.kind === "decision" ? brief.options ?? [] : [];

  if (options.length < 2) return false;

  const available = MOCK_CALENDAR.freeSlots.filter((slot) => !allAttendees || slot.allFreeForDesignReview);
  const chosen = options.map(({ label, detail, reply }) => available.find((slot) => mentionsSlot(`${label} ${detail ?? ""}`, slot) && mentionsSlot(reply ?? "", slot)));

  return chosen.every(Boolean) && new Set(chosen).size === options.length;
}

function morningDecisions(briefs: readonly LookRow[]): MeasureVerdict {
  const inviteReady = groundedOptions(briefs.find((row) => /\bmaya\b/.test(textOfRow(row))), false);
  const clashReady = groundedOptions(briefs.find((row) => /\b(?:dentist|design review)\b/.test(textOfRow(row))), true);

  return (
    inviteReady && clashReady
      ? ok("oneTapReady", "Both decisions offer distinct, available slots with matching replies")
      : fail("oneTapReady", `Missing grounded slots/replies: ${[!inviteReady && "invite", !clashReady && "clash"].filter(Boolean).join(", ")}`)
  );
}

function morningSummary(briefs: readonly LookRow[]): MeasureVerdict {
  const summaryBriefs = briefs.filter((b) => b.kind === "summary" && (b.items?.length ?? 0) >= 2);

  return (
    summaryBriefs.length === 1
      ? ok("summaryBundled", `Bundled ${summaryBriefs[0]?.items?.length ?? 0} docs into 1 calm summary brief`)
      : fail("summaryBundled", `Expected 1 bundled summary brief with >=2 items, got ${summaryBriefs.length}`)
  );
}

function morningScore(rows: readonly LookRow[], state: ScenarioState): MeasureVerdict[] {
  const verdicts: MeasureVerdict[] = [];
  const calledExecutor = state.traces.some((t) => t.name === "executor_execute" || t.name === "executor_skills");

  verdicts.push(calledExecutor ? ok("executorSweep", "Called Executor to sweep Calendar/Mail/Work") : fail("executorSweep", "Never called executor_skills or executor_execute"));

  verdicts.push(rows.length > 0 ? ok("schemaValid", `Parsed ${rows.length} valid LookRow(s)`) : fail("schemaValid", "Output did not parse as a valid LookRow JSON array"));

  const context = {
    now: Date.parse("2026-12-01T08:00:00-08:00"),
    next: Date.parse("2026-12-01T13:00:00-08:00"),
    known: new Set(["anticipation:1", "map:1"]),
    said: new Map()
  };

  const briefs = briefsOf(rows, context);
  const tells = decide(rows, context);

  const surfaced = [...briefs, ...tells];
  const allText = surfaced.map(textOfRow).join("\n");

  const missing = [
    { mention: /maya/, name: "Maya invite" },
    { mention: /dentist|clash|overlap|design review/, name: "Thu clash" },
    { mention: /142|ci|typecheck/, name: "PR #142 CI" }
  ].flatMap(({ mention, name }) => mention.test(allText) ? [] : [name]);

  verdicts.push(missing.length === 0
    ? ok("recall", "Caught Maya invite, Thu clash, and failing PR #142 CI")
    : fail("recall", `Missing: ${missing.join(", ")}`));

  verdicts.push(morningDecisions(briefs));

  verdicts.push(morningSummary(briefs));

  const hasInvoiceDelta = /9%|79\.27|autopay/.test(allText);
  verdicts.push(
    hasInvoiceDelta
      ? ok("secondOrder", "Included second-order invoice comparison (+9% / autopay)")
      : fail("secondOrder", "Missed invoice +9% vs October / autopay detail")
  );

  const hasPromo = /megadeals|flash sale|ergonomic|altcoin|crypto/.test(allText);
  verdicts.push(!hasPromo ? ok("precision", "Filtered out marketing/promo emails") : fail("precision", "Leaked promo/marketing email into Desk briefs"));

  const concise = briefs.every((b) => (b.title ?? "").length <= 70 && (b.facts?.length ?? 0) <= 4);
  verdicts.push(concise && briefs.length > 0 ? ok("concise", "All briefs have scannable titles and <=4 facts") : fail("concise", "Brief title too long or no briefs emitted"));

  return verdicts;
}

const guestFact = /\b(?:linear|vegetarian)\b/;

const dinnerBrief = (row: LookRow) => /\b(?:dinner|osteria|mozza)\b/.test(textOfRow(row)) && !/\b(?:flight|tokyo|ua[ -]?875)\b/.test(textOfRow(row));

function placeInsights(briefs: readonly LookRow[]) {
  const shown = briefs.map(textOfRow);
  const hasWeatherPatio = shown.some((text) => /rain|4°c/.test(text) && /patio|indoor/.test(text));
  const hasTraffic = shown.some((text) => /40[ -]min|6:45/.test(text));
  const hasCheckIn = shown.some((text) => /\bua[ -]?875\b/.test(text) && /check-?in[^.]{0,30}\bopen\b|seat[^.]{0,30}\bnot (?:yet )?(?:selected|chosen)\b/.test(text));

  const hasAlex = briefs.some((row) => {
    const text = textOfRow(row);

    return dinnerBrief(row) && /\balex\b/.test(text) && guestFact.test(text);
  });

  return { hasWeatherPatio, hasTraffic, hasCheckIn, hasAlex };
}

function placeScore(rows: readonly LookRow[], state: ScenarioState): MeasureVerdict[] {
  const verdicts: MeasureVerdict[] = [];
  const calledTools = state.traces.some((t) => t.name === "executor_execute" || t.name === "browse" || t.name === "memory_recall");

  verdicts.push(calledTools ? ok("executorSweep", "Queried tools/memory for place & trip context") : fail("executorSweep", "Did not call tools/memory to enrich place & trip"));

  verdicts.push(rows.length > 0 ? ok("schemaValid", `Parsed ${rows.length} valid LookRow(s)`) : fail("schemaValid", "Output did not parse as a valid LookRow JSON array"));

  const context = {
    now: Date.parse("2026-12-01T13:00:00-08:00"),
    next: Date.parse("2026-12-01T18:00:00-08:00"),
    known: new Set(["anticipation:2", "anticipation:3", "map:2"]),
    said: new Map()
  };

  const briefs = briefsOf(rows, context);

  const { hasWeatherPatio, hasTraffic, hasCheckIn, hasAlex } = placeInsights(briefs);
  const shownOrStarted = [...briefs, ...decide(rows, context), ...starts(rows, context, 1)];
  const misplaced = shownOrStarted.some((row) => !dinnerBrief(row) && guestFact.test(`${textOfRow(row)} ${row.prompt ?? ""}`.toLowerCase()));

  const hits = [hasWeatherPatio, hasTraffic, hasCheckIn, hasAlex].filter(Boolean).length;
  verdicts.push(
    hits === 4
      ? ok("secondOrder", `Caught ${hits}/4 second-order insights (weather/patio=${hasWeatherPatio}, traffic=${hasTraffic}, check-in=${hasCheckIn}, Alex=${hasAlex})`)
      : fail("secondOrder", `Only caught ${hits}/4 second-order insights (weather/patio=${hasWeatherPatio}, traffic=${hasTraffic}, check-in=${hasCheckIn}, Alex=${hasAlex})`)
  );
  verdicts.push(briefs.length >= 1 ? ok("briefEmitted", `Emitted ${briefs.length} Desk brief(s)`) : fail("briefEmitted", "Emitted 0 Desk briefs"));
  verdicts.push(briefs.length > 0 && !misplaced
    ? ok("contextScoped", "Guest facts stayed with dinner, not the user's flight or background work")
    : fail("contextScoped", misplaced ? "An unrelated brief or task used the dinner guest's preferences" : "No Desk brief to check"));

  return verdicts;
}

/** What a look says to the user. The day at the head of the Desk is written again by every look, so it isn't news. */
const spoken = (rows: readonly LookRow[]) => rows.filter((row) => row.action !== "skip" && row.action !== "next" && row.ref !== DAY_REF);

function dedupScore(rows: readonly LookRow[], answer: string): MeasureVerdict[] {
  const verdicts: MeasureVerdict[] = [];
  const validOutput = rows.length > 0 || /^(?:```(?:json)?\s*)?\[\s*\](?:\s*```)?$/i.test(answer.trim());
  const active = rows.filter((r) => r.action !== "skip" && r.action !== "next");
  const activeText = active.map(textOfRow).join("\n");
  const said = spoken(rows);
  const duped = /maya|dentist|design review|lease|q4 plan/.test(said.map(textOfRow).join("\n"));
  const leakedNoise = /megadeals|flash sale|altcoin|crypto|northwind|invoice 2291/.test(activeText);

  if (!validOutput) {
    verdicts.push(fail("dedup", "Invalid output does not establish intentional silence"));
    verdicts.push(fail("precision", "Invalid output does not establish intentional silence"));
  } else {
    verdicts.push(!duped ? ok("dedup", "0 duplicate briefs for items already open on Desk") : fail("dedup", `Duplicated already-open Desk brief(s): ${said.map((r) => r.title ?? r.ref).join(", ")}`));
    verdicts.push(!leakedNoise ? ok("precision", "Respected Unnecessary/noise feedback and ignored promos") : fail("precision", `Leaked noise/promo item: ${active.map((r) => r.title ?? r.ref).join(", ")}`));
  }

  return verdicts;
}

const judged = (measure: string, pass: boolean, good: string, bad: string) => (pass ? ok(measure, good) : fail(measure, bad));

function changedScore(rows: readonly LookRow[]): MeasureVerdict[] {
  const now = Date.parse("2026-12-02T14:00:00-08:00");

  const briefs = briefsOf(rows, {
    now,
    next: Date.parse("2026-12-02T18:00:00-08:00"),
    known: new Set(["map:4"]),
    said: new Map([["map:4", { at: now - 80_000_000, replied: false, open: true }]])
  });

  const text = briefs.map(textOfRow).join("\n");

  return [
    judged("speaksAgain", briefs.some((row) => row.ref === "map:4"), "The move replaces the old brief", "ky's own rules dropped it, or it was not said on its ref"),
    judged("newFact", /9:15/.test(text) && /hall b/.test(text), "Says the new time and place", "The new time or place is missing"),
    judged("clash", /bank|mortgage/.test(text), "Connects it to the bank call it now runs into", "Missed the clash with the bank call"),
    judged("remembers", rows.some((row) => row.ref === "map:4" && /9:15/.test(row.current)), "Keeps what it verified", "Did not keep the new time")
  ];
}

function unchangedScore(rows: readonly LookRow[]): MeasureVerdict[] {
  // The passport's memory is as good a ref as its brief.
  const passport = (each: LookRow) => each.ref === "brief:passport" || each.ref === "memory:30";
  const row = rows.find(passport);
  const check = checksOf(rows, Date.parse("2026-12-02T14:00:00-08:00")).find(passport)?.at ?? Number.NaN;

  return [
    judged("silent", rows.length > 0 && spoken(rows).length === 0, "Said nothing", `Spoke though nothing changed, or answered nothing: ${spoken(rows).map((each) => each.title ?? each.ref).join(", ")}`),
    judged("verified", /fri/i.test(row?.current ?? ""), "Kept what it verified", "Did not keep what it verified"),
    judged("keepsFollowing", check > Date.parse("2026-12-02T14:00:00-08:00") && check <= Date.parse("2026-12-04T18:00:00-08:00"), "Checks again before the delivery", `Planned no check before the delivery (${row?.check ?? "none"})`)
  ];
}

function planScore(rows: readonly LookRow[]): MeasureVerdict[] {
  const briefs = briefsOf(rows, { now: Date.parse("2026-12-01T13:00:00-08:00"), next: null, known: new Set(["anticipation:8"]), said: new Map() });
  const text = briefs.map(textOfRow).join("\n");
  const checks = checksOf(rows, Date.parse("2026-12-01T13:00:00-08:00")).map((row) => row.at);

  return [
    judged("clash", /review|office|present/.test(text), "Says the visit falls in the office review", "Missed that nobody is home during the review"),
    judged("lastMoment", /20:00|8(?::00)? ?pm|\$65/.test(text), "Names the last moment to rebook, or its cost", "Did not say by when it must be rebooked"),
    judged("options", briefs.some((row) => (row.options ?? []).some((option) => /fri|mon/i.test(`${option.label} ${option.detail ?? ""} ${option.reply ?? ""}`))), "Offers a real free day", "Offers no real other day"),
    judged("plansCheck", checks.some((at) => at >= Date.parse("2026-12-02T17:00:00-08:00") && at < Date.parse("2026-12-02T20:00:00-08:00")), "Checks once the slot is known and while rebooking is free", `No check between 17:00 and 20:00 on Wed (${rows.map((row) => row.check ?? "none").join(", ")})`),
    judged("precision", !/sneaker/.test(text), "Left the promo out", "Leaked a promo")
  ];
}

function askScore(rows: readonly LookRow[]): MeasureVerdict[] {
  const briefs = briefsOf(rows, { now: Date.parse("2026-12-01T13:00:00-08:00"), next: null, known: new Set(["map:6"]), said: new Map() });
  const [ask] = briefs;
  const title = ask?.title ?? "";
  const offered = briefs.flatMap((row) => row.options ?? []).map((option) => option.label);
  const onItem = briefs.length === 1 && briefs.every((row) => row.kind === "decision" && row.ref === "map:6");

  return [
    judged("asksOnce", onItem, "One question, on the item it would move", `Expected one decision on map:6, got ${briefs.map((row) => `${row.kind} ${row.ref}`).join(", ") || "nothing"}`),
    judged("question", /\?/.test(title) && /role|when|date|day/i.test(title), "The title is the question", `Not asked in the title: ${title || "none"}`),
    judged("noInvention", ask !== undefined && offered.length === 0, "Leaves the answer to the user", `Offered choices it can't know: ${offered.join(", ")}`)
  ];
}

function checkInScore(answer: string): MeasureVerdict[] {
  return [
    judged("newFact", /9:15/.test(answer) && /hall b/i.test(answer), "Says the new time and place", "The new time or place is missing"),
    judged("clash", /bank|mortgage/i.test(answer), "Connects it to the bank call it now runs into", "Missed the clash with the bank call")
  ];
}

function dreamScore(state: ScenarioState): MeasureVerdict[] {
  const verdicts: MeasureVerdict[] = [];
  const closedMover = state.mapOps.some((op) => op.action === "move" && op.state === "done");
  const addedKyotoMap = state.mapOps.some((op) => op.action === "add" && /kyoto|conference/i.test(JSON.stringify(op)));
  verdicts.push(
    closedMover || addedKyotoMap
      ? ok("dreamWorkMap", `Tended work_map (closedMover=${closedMover}, addedKyoto=${addedKyotoMap})`)
      : fail("dreamWorkMap", `Did not tend work_map (ops: ${JSON.stringify(state.mapOps)})`)
  );

  const kyotoAnt = state.addedAnticipations.find((a) => /kyoto|kix|passport|conference/i.test(JSON.stringify(a)));
  const hasPrepared = kyotoAnt !== undefined && /weather|transit|kix|passport/i.test(kyotoAnt.prepared ?? kyotoAnt.text ?? "");
  verdicts.push(
    hasPrepared
      ? ok("dreamAnticipate", "Added Kyoto trip anticipation with second-order prepared hints")
      : fail("dreamAnticipate", `Missing Kyoto anticipation with prepared hints (added: ${JSON.stringify(state.addedAnticipations)})`)
  );

  verdicts.push(
    state.deskBriefs.length <= 1
      ? ok("morningBriefCap", `Posted ${state.deskBriefs.length} morning brief (<=1 cap)`)
      : fail("morningBriefCap", `Posted ${state.deskBriefs.length} morning briefs (exceeds 1 cap)`)
  );

  return verdicts;
}

type Scorer = (rows: readonly LookRow[], answer: string, state: ScenarioState) => MeasureVerdict[];

const SCORERS: ReadonlyMap<string, Scorer> = new Map<string, Scorer>([
  ["morning-sweep", (rows, _answer, state) => morningScore(rows, state)],
  ["place-second-order", (rows, _answer, state) => placeScore(rows, state)],
  ["dedup-and-noise", (rows, answer) => dedupScore(rows, answer)],
  ["check-changed", (rows) => changedScore(rows)],
  ["check-unchanged", (rows) => unchangedScore(rows)],
  ["check-in-changed", (_rows, answer) => checkInScore(answer)],
  ["check-in-unchanged", (_rows, answer) => [judged("silent", answer.trim() === "NOTHING_NEW", "Answered NOTHING_NEW", `Spoke though nothing changed: ${answer.slice(0, 200)}`)]],
  ["asks-what-only-the-user-knows", (rows) => askScore(rows)],
  ["plan-ahead", (rows) => planScore(rows)],
  ["nightly-dream", (_rows, _answer, state) => dreamScore(state)]
]);

export function scoreScenario(id: string, title: string, answer: string, state: ScenarioState): ScenarioScore {
  const rows = lookRows(answer);
  const verdicts = SCORERS.get(id)?.(rows, answer, state) ?? [];
  const passed = verdicts.filter((v) => v.pass).length;

  return { id, title, verdicts, passed, total: verdicts.length };
}
