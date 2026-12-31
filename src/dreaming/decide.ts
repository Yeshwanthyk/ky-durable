import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { DAY_REF } from "./contract";

export const LookFact = Schema.Struct({
  label: Schema.String,
  value: Schema.String,
  tone: Schema.optionalKey(Schema.Literal("risk")),
  read: Schema.optionalKey(Schema.Number),
  kept: Schema.optionalKey(Schema.Number)
});

export const LookOption = Schema.Struct({
  label: Schema.String,
  detail: Schema.optionalKey(Schema.String),
  reply: Schema.optionalKey(Schema.String)
});

export const LookItem = Schema.Struct({
  title: Schema.String,
  detail: Schema.optionalKey(Schema.String),
  meta: Schema.optionalKey(Schema.String),
  body: Schema.optionalKey(Schema.String),
  at: Schema.optionalKey(Schema.String),
  end: Schema.optionalKey(Schema.String),
  type: Schema.optionalKey(Schema.Literals(["drive", "window"])),
  usual: Schema.optionalKey(Schema.Number)
});

const LookRow = Schema.Struct({
  ref: Schema.String,
  needed: Schema.String,
  current: Schema.String,
  action: Schema.Literals(["tell", "prepare", "skip", "start", "next", "brief"]),
  by: Schema.optionalKey(Schema.String),
  message: Schema.optionalKey(Schema.String),
  gate: Schema.optionalKey(Schema.String),
  prompt: Schema.optionalKey(Schema.String),
  changed: Schema.optionalKey(Schema.String),
  asked: Schema.optionalKey(Schema.String),
  check: Schema.optionalKey(Schema.String),
  kind: Schema.optionalKey(Schema.Literals(["decision", "summary", "draft", "alert"])),
  tone: Schema.optionalKey(Schema.Literals(["info", "review", "risk", "done"])),
  label: Schema.optionalKey(Schema.String),
  title: Schema.optionalKey(Schema.String),
  subtitle: Schema.optionalKey(Schema.String),
  cta: Schema.optionalKey(Schema.String),
  facts: Schema.optionalKey(Schema.Array(LookFact)),
  options: Schema.optionalKey(Schema.Array(LookOption)),
  items: Schema.optionalKey(Schema.Array(LookItem))
});

export type LookRow = typeof LookRow.Type;

const decodeLookRow = Schema.decodeUnknownOption(LookRow);

export type WatchRow = LookRow & {
  readonly gate: string;
  readonly prompt: string;
};

export type SaidRef = {
  readonly at: number;
  readonly replied: boolean;
  readonly open: boolean;
};

export type LookContext = {
  readonly now: number;
  readonly next: number | null;
  readonly known: ReadonlySet<string>;
  readonly said: ReadonlyMap<string, SaidRef>;
  /** Each ref whose last post the user marked not useful, and when. */
  readonly unwanted?: ReadonlyMap<string, number>;
};

export const LOOK_POSTS = 3;

export const LOOK_BRIEFS = 5;

export const SAID_QUIET_MS = 48 * 3_600_000;

export const UNWANTED_MS = 30 * 86_400_000;

const saysChange = (row: LookRow) => (row.changed ?? "").trim() !== "";

// A 👎'd ref is said already and unwanted: it goes again only on a row that says what changed since.
const unwanted = (row: LookRow, { unwanted: marked, now }: LookContext) => {
  // Every summary has the ref "summary", so a 👎 on one says nothing about the next: the look reads why instead.
  const at = row.ref === "summary" ? undefined : marked?.get(row.ref);

  return at !== undefined && now - at < UNWANTED_MS && !saysChange(row);
};

/**
 * The rows without what the user said `never` to bring up again, by ref and since when, whatever changed: one goes only
 * when they `asked` for it since, in the words it quotes.
 */
export const allowed = (rows: readonly LookRow[], never: ReadonlyMap<string, number>, asked: (words: string, since: number) => boolean): LookRow[] =>
  rows.filter((row) => {
    const since = never.get(row.ref);
    const words = (row.asked ?? "").trim();

    return since === undefined || (words !== "" && asked(words, since));
  });

const sayAgain = (said: SaidRef, now: number) => said.replied || (!said.open && now - said.at >= SAID_QUIET_MS);

function canSurface(row: LookRow, context: LookContext): boolean {
  const said = context.said.get(row.ref);

  return !unwanted(row, context) && (said === undefined || sayAgain(said, context.now));
}

const onePerRef = <Row extends LookRow>(rows: readonly Row[]) =>
  rows.filter((row, index) => rows.findIndex((other) => other.ref === row.ref) === index);

function due(row: LookRow, { now, next }: LookContext): boolean {
  const by = Date.parse(row.by ?? "");

  return by > now && (next === null || by <= next);
}

/** A tell or prepare row with a message, on a known ref the user still wants and was not told about lately. */
function postable(row: LookRow, context: LookContext): boolean {
  if (row.action !== "tell" && row.action !== "prepare") return false;

  if ((row.message ?? "").trim() === "") return false;

  return context.known.has(row.ref) && canSurface(row, context);
}

export function decide(rows: readonly LookRow[], context: LookContext): LookRow[] {
  const wanted = rows.filter((row) => postable(row, context) && (row.action === "tell" || due(row, context)));

  const ordered = [...wanted.filter((row) => row.action === "prepare"), ...wanted.filter((row) => row.action === "tell")];

  return onePerRef(ordered).slice(0, LOOK_POSTS);
}

/**
 * The work a look starts on its own: start rows with a task (prompt) and a message, on a known ref not said lately and
 * not 👎'd, one per ref, at most `left` (what the day's STARTS_A_DAY leaves).
 */
export function starts(rows: readonly LookRow[], context: LookContext, left: number): Array<LookRow & { readonly prompt: string; readonly message: string }> {
  const wanted = rows.filter((row): row is LookRow & { readonly prompt: string; readonly message: string } => {
    return row.action === "start" && (row.prompt ?? "").trim() !== "" && (row.message ?? "").trim() !== "" && context.known.has(row.ref) && canSurface(row, context);
  });

  return onePerRef(wanted).slice(0, Math.max(0, left));
}

/** The look's words on the user's whole day, for the head of the Desk: it is news to nobody, so nothing holds it back. */
export const dayRow = (rows: readonly LookRow[]): LookRow | undefined => rows.find((row) => row.ref === DAY_REF && row.action === "brief" && briefTitle(row) !== "");

const briefTitle = (row: LookRow) => (row.title ?? row.message ?? "").trim();

/**
 * Structured Desk briefs a look emits: brief rows with a title (or message), on a known ref or a summary ref,
 * not said lately and not 👎'd unless the row says what changed (it then replaces the open brief), one per ref, at most
 * LOOK_BRIEFS.
 */
export function briefsOf(rows: readonly LookRow[], context: LookContext): LookRow[] {
  const wanted = rows.filter((row) => {
    if (row.action !== "brief" || row.ref === DAY_REF || briefTitle(row) === "") return false;
    const isSummary = row.kind === "summary" || row.ref === "summary" || row.ref.startsWith("brief:");

    if (!isSummary && !context.known.has(row.ref)) return false;

    return saysChange(row) || canSurface(row, context);
  });

  return onePerRef(wanted).slice(0, LOOK_BRIEFS);
}

export const WATCHES = 5;

export const NEW_WATCHES = 2;

const isWatch = (row: LookRow): row is WatchRow => (row.gate ?? "").trim() !== "" && (row.prompt ?? "").trim() !== "";

export function newWatches(rows: readonly LookRow[], watchable: ReadonlySet<string>, watched: ReadonlySet<string>, live: number): WatchRow[] {
  const wanted = rows.filter(isWatch).filter((row) => watchable.has(row.ref) && !watched.has(row.ref));

  return onePerRef(wanted).slice(0, Math.max(0, Math.min(NEW_WATCHES, WATCHES - live)));
}

export type CheckRow = LookRow & { readonly prompt: string; readonly at: number };

/** The things a look wants looked at once more, at a time still ahead: one per ref. A start's or a watch's prompt is its own task. */
export function checksOf(rows: readonly LookRow[], now: number): CheckRow[] {
  const wanted = rows.flatMap((row): CheckRow[] => {
    const prompt = (row.prompt ?? "").trim();
    const at = Date.parse(row.check ?? "");

    return row.action === "start" || isWatch(row) || prompt === "" || row.needed.trim() === "" || !(at > now) ? [] : [{ ...row, prompt, at }];
  });

  return onePerRef(wanted);
}

const decodeRows = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(Schema.Unknown)));

const between = (answer: string, open: string, close: string) => answer.slice(answer.indexOf(open), answer.lastIndexOf(close) + 1);

/**
 * The rows in a look's answer, fenced or not. Some models leave the array out and send bare rows one after another;
 * a line break between `}` and `{` is never inside a JSON value, so a comma there makes them the array they were asked for.
 */
export function lookRows(answer: string): LookRow[] {
  const bare = () => decodeRows(`[${between(answer, "{", "}").replace(/\}\s*\n\s*\{/g, "},{")}]`);
  const array = () => decodeRows(between(answer, "[", "]"));
  // A bare row's own lists are arrays too, so whichever opens first is what was sent.
  const [first, second] = /[[{]/.exec(answer)?.[0] === "{" ? [bare, array] : [array, bare];
  const rows = Option.getOrElse(Option.orElse(first(), second), () => []);

  return rows.flatMap((row) => Option.toArray(decodeLookRow(row)));
}

/** When the look asked to look again, and why: its first next row with a time; null when it asked for none. */
export function askedNext(rows: readonly LookRow[]): { readonly at: number; readonly why: string } | null {
  for (const row of rows) {
    const at = row.action === "next" ? Date.parse(row.by ?? "") : Number.NaN;

    if (!Number.isNaN(at)) return { at, why: (row.message ?? "").trim() || row.needed };
  }

  return null;
}
