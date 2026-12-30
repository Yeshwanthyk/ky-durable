import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import Type, { type Static, type TSchema } from "typebox";
import { decodeOr, parseOr } from "../core/decode";
import type { Refusable } from "../core/edge";
import { AGENT_EFFORTS, AGENT_MODELS, AGENT_NAMES, type Agent, type AgentModel, AgentModelSchema } from "../machines/contract";
import { type ModelChoice, ModelChoiceSchema, ThinkingLevelSchema } from "../settings/contract";

export type { Automations } from "./wiring";

export { failedRoutine, failureWords } from "./failure-words";

export { nextLocals } from "./zoned";

export type { TaskFeed } from "./tasks";

export const AUTOMATION_TABLES = Object.freeze({
  automations: "ky_automations",
  checkIns: "ky_check_ins",
  tasks: "ky_tasks",
  taskSteps: "ky_task_steps",
  deliveries: "ky_deliveries"
} as const);

export const AUTOMATION_TOOL = "automation";

export const EXTENSIONS = Object.freeze({ automations: "automations", checkInGuard: "check-in-guard" } as const);

export const CHECK_IN_TOOLS: readonly string[] = Object.freeze(["executor_skills", "executor_execute", "browse"]);

const CHECK_IN_ENDS = `If you find nothing new, or nothing they could act on now, answer exactly NOTHING_NEW and nothing else. Otherwise answer with only the new facts, each with its source link, in a few lines.

What to look at:
`;

const DATED_CHECK_IN = `[check-in] You are looking again, at the time ky planned, at something that matters to the user. Look where the answer is: a public page, or their own apps with executor_skills and executor_execute. Search the web for it in general terms: never put the user's name, their family's names or their address in a query. Compare with what was known. When it moved, say what it means for them: what it now clashes with in their calendar, by when they must act, and what they can choose. Read only; change nothing anywhere.

${CHECK_IN_ENDS}`;

const WATCH_CHECK_IN = `[check-in] You are looking at something ky watches for the user: its gate's answer changed, and what it returned is under "Gate found:" below. Say what changed and what it means for them. Look further only where that answer needs it, and never put the user's name, their family's names or their address in a web search. Read only; change nothing anywhere.

${CHECK_IN_ENDS}`;

/** What a check-in's run is told before its prompt: a look's watch reads what its gate found; a dated check-in, a look's or a dream's, looks at the source. */
export const checkInPreamble = (watch: boolean): string => (watch ? WATCH_CHECK_IN : DATED_CHECK_IN);

export const AUTOMATION_SOURCE = "automation:";

const ModelColumn = Schema.NullOr(
  Schema.fromJsonString(
    Schema.Struct({
      provider: Schema.String,
      modelId: Schema.String,
      thinkingLevel: Schema.Literals(["off", "minimal", "low", "medium", "high", "xhigh", "max"])
    }) satisfies Schema.Codec<ModelChoice, unknown>
  )
).pipe(Schema.catchDecoding(() => Effect.succeed(Option.some(null))));

const AutomationStatus = Schema.Literals(["active", "paused", "done", "archived"]);

export type AutomationStatus = typeof AutomationStatus.Type;

const Author = Schema.Literals(["user", "ky", "dream"]);

export type AutomationAuthor = typeof Author.Type;

const Nullable = <T extends TSchema>(schema: T) => Type.Union([schema, Type.Null()]);

const StoredAutomation = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  prompt: Schema.String,
  cron: Schema.NullOr(Schema.String),
  zone: Schema.NullOr(Schema.String).pipe(Schema.withDecodingDefaultKey(Effect.succeed("UTC"))),
  at: Schema.NullOr(Schema.Number),
  model: ModelColumn,
  machine: Schema.NullOr(Schema.String),
  /** The agent a run on a machine starts; null, the machine's own. A row from before agents has none. */
  agent: Schema.NullOr(Schema.Literals(["claude", "codex"])).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
  chat: Schema.String,
  gate: Schema.NullOr(Schema.String),
  gate_checked_at: Schema.NullOr(Schema.Number),
  gate_note: Schema.NullOr(Schema.String),
  gate_errors: Schema.Number,
  watch: Schema.NullOr(Schema.Int),
  post: Schema.Int,
  created_by: Author,
  /** Whose it is: "ky", or the id of the specialist it runs as. A row from before owners is ky's. */
  owner: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed("ky"))),
  status: AutomationStatus,
  schedule_id: Schema.NullOr(Schema.String),
  created_at: Schema.Number,
  updated_at: Schema.Number
});

export type AutomationRow = Readonly<Omit<typeof StoredAutomation.Type, "post"> & { post: boolean }>;

export const AutomationDraftSchema = Type.Object({
  title: Type.String(),
  prompt: Type.String(),
  cron: Nullable(Type.String()),
  at: Nullable(Type.Number()),
  model: Nullable(ModelChoiceSchema),
  machine: Nullable(Type.String()),
  // Optional on the wire: a page from before agents sends none, for the machine's own.
  agent: Type.Optional(Nullable(Type.Union([Type.Literal("claude"), Type.Literal("codex")]))),
  chat: Type.String(),
  gate: Nullable(Type.String()),
  post: Type.Optional(Type.Boolean()),
  /** Settings' Owner: ky, or a specialist's id. Only the user's own save moves an automation to another owner. */
  owner: Type.Optional(Type.String())
});

export type AutomationDraft = Pick<AutomationRow, "title" | "prompt" | "cron" | "at" | "model" | "machine" | "agent" | "chat" | "gate"> & Partial<Pick<AutomationRow, "post" | "owner">>;

/**
 * Where and how an automation's run starts. The cloud: a subagent on a model ky offers, null for the
 * subagents model. A machine: its agent, null for the machine's own, and that agent's model, null
 * for its CLI's own; a model needs an agent, since the agent's CLI names it.
 *
 * A row keeps these as its columns, `machine`, `agent` and `model`, where a model on a machine is
 * `{ provider: agent, modelId, thinkingLevel }`; read them through `runnerOfRow`, never one by one.
 */
export type Runner =
  | { readonly kind: "cloud"; readonly model: ModelChoice | null }
  | { readonly kind: "machine"; readonly machine: string; readonly agent: Agent | null; readonly model: AgentModel | null };

type RunnerColumns = Pick<AutomationRow, "machine" | "agent" | "model">;

const isAgent = (provider: string): provider is Agent => provider === "claude" || provider === "codex";

/** An agent's model as a row's model column keeps it. */
export const agentChoice = (agent: Agent, model: AgentModel, thinkingLevel: ModelChoice["thinkingLevel"] = model.effort ?? "off"): ModelChoice => ({
  provider: agent,
  modelId: model.id,
  thinkingLevel
});

/** Why these columns are no way to run, or undefined: what a save refuses, and a read drops. */
export function runnerProblem({ machine, agent, model }: RunnerColumns): string | undefined {
  if (machine === null) {
    if (agent !== null) return "An agent is picked only for a run on a machine; a run in the cloud is a subagent.";

    return model !== null && isAgent(model.provider) ? `${model.modelId} is ${AGENT_NAMES[model.provider]}'s: pick a machine for it, or a model ky offers.` : undefined;
  }

  if (model === null) return undefined;

  if (agent === null) return "Pick the agent too: a model on a machine is its agent's.";

  if (model.provider !== agent || !AGENT_MODELS[agent].includes(model.modelId)) return `A run as ${AGENT_NAMES[agent]} takes one of its models: ${AGENT_MODELS[agent].join(", ")}.`;

  return undefined;
}

/** Where and how a row runs. */
export function runnerOfRow({ machine, agent, model }: RunnerColumns): Runner {
  if (machine === null) return { kind: "cloud", model };

  if (agent === null || model === null) return { kind: "machine", machine, agent, model: null };
  const effort = AGENT_EFFORTS[agent].find((level) => level === model.thinkingLevel) ?? null;

  return { kind: "machine", machine, agent, model: { id: model.modelId, effort } };
}

function wordsProblem(draft: Pick<AutomationDraft, "title" | "prompt">): string | undefined {
  return draft.title.trim() && draft.prompt.trim() ? undefined : "An automation needs a title and a prompt.";
}

function timingProblem(draft: Pick<AutomationDraft, "cron" | "at">): string | undefined {
  if ((draft.cron === null) === (draft.at === null)) return "Give exactly one of cron or at.";

  if (draft.at !== null && !Number.isFinite(draft.at)) return "at must be an ISO time, like 2026-10-06T09:00:00Z.";

  return undefined;
}

function gateProblem(gate: string | null): string | undefined {
  return gate !== null && gate.trim() === "" ? "A gate is an Executor program; leave it out for none." : undefined;
}

export function draftProblem(draft: Pick<AutomationDraft, "title" | "prompt" | "cron" | "at" | "gate">): string | undefined {
  return wordsProblem(draft) ?? timingProblem(draft) ?? gateProblem(draft.gate);
}

export type CheckIns = { readonly on: boolean; readonly zone: string | null; readonly pinned: boolean };

export type ZoneView = CheckIns & { readonly detected: string | null };

const TaskKindSchema = Type.Union([Type.Literal("cloud"), Type.Literal("machine")]);

export type TaskKind = Static<typeof TaskKindSchema>;

const TaskStatusSchema = Type.Union([
  Type.Literal("queued"),
  Type.Literal("working"),
  Type.Literal("done"),
  Type.Literal("failed"),
  Type.Literal("stopped")
]);

export type TaskStatus = Static<typeof TaskStatusSchema>;

const TaskStepSchema = Type.Object({ at: Type.Number(), text: Type.String() });

type TaskStep = Readonly<Static<typeof TaskStepSchema>>;

const StepStateSchema = Type.Union([Type.Literal("running"), Type.Literal("done"), Type.Literal("failed")]);

const TaskLogStepSchema = Type.Object({
  seq: Type.Number(),
  call: Nullable(Type.String()),
  at: Type.Number(),
  ended_at: Nullable(Type.Number()),
  state: StepStateSchema,
  text: Type.String(),
  detail: Type.String(),
  input: Type.String(),
  output: Type.String()
});

export type TaskLogStep = Readonly<Static<typeof TaskLogStepSchema>>;

export const taskLogRows = (rows: readonly unknown[]): TaskLogStep[] => rows.flatMap((row) => decodeOr(TaskLogStepSchema, row, undefined) ?? []);

const StepsColumn = Type.Array(TaskStepSchema);

const AgentSchema = Type.Union([Type.Literal("claude"), Type.Literal("codex")]);

/** A machine task's pinned model, as JSON; anything else is no pin, the agent's own. */
const AgentModelColumn = Schema.NullOr(Schema.fromJsonString(AgentModelSchema)).pipe(Schema.catchDecoding(() => Effect.succeed(Option.some(null))));

const decodeAgentModel = Schema.decodeUnknownSync(AgentModelColumn);

const StoredTask = Type.Object({
  id: Type.String(),
  kind: TaskKindSchema,
  source: Type.String(),
  worker: Type.String(),
  title: Type.String(),
  status: TaskStatusSchema,
  summary: Type.String(),
  steps: Type.String(),
  session: Nullable(Type.String()),
  agent: Nullable(AgentSchema),
  model: Type.Optional(Nullable(Type.String())),
  chat: Nullable(Type.String()),
  created_at: Type.Number(),
  updated_at: Type.Number(),
  started_at: Nullable(Type.Number()),
  finished_at: Nullable(Type.Number()),
  turns: Nullable(Type.Number()),
  cost_usd: Nullable(Type.Number())
});

export type TaskRow = Readonly<Omit<Static<typeof StoredTask>, "steps" | "agent" | "model"> & { steps: readonly TaskStep[]; agent: Agent | null; model: AgentModel | null }>;

export type TaskPatch = Partial<Pick<TaskRow, "title" | "status" | "summary" | "session">>;

export const DeliverySchema = Type.Object({
  id: Type.String(),
  session: Type.String(),
  content: Type.String(),
  line: Type.String(),
  ref: Type.String(),
  kind: Type.Optional(Type.Union([Type.Literal("event"), Type.Literal("look"), Type.Literal("post"), Type.Literal("chat")])),
  cards: Type.Optional(Nullable(Type.String()))
});

export type Delivery = Readonly<Static<typeof DeliverySchema>>;

export const SessionRow = Type.Object({ session: Type.String() });

export const ColumnInfo = Type.Object({ name: Type.String() });

export type TaskNamer = {
  readonly title: (id: string, text: string) => void;
  readonly summary: (id: string, text: string) => void;
};

const SUMMARY_CHARS = 240;

export function summarize(text: string): string {
  const line = text.trim().split("\n").find((part) => part.trim() !== "") ?? "";

  return line.length > SUMMARY_CHARS ? `${line.slice(0, SUMMARY_CHARS - 1)}…` : line;
}

export type LastRun = Pick<TaskRow, "id" | "status" | "summary" | "finished_at">;

export type RunInfo = Pick<TaskRow, "id" | "status" | "summary" | "created_at" | "started_at" | "finished_at" | "cost_usd">;

export const RUN_HISTORY = 14;

export type AutomationView = Omit<AutomationRow, "schedule_id" | "zone"> & {
  readonly zone: string;
  /** Why its runs won't start as it says now, such as its model gone or its machine's runner too old; null when they will. */
  readonly runner_note: string | null;
  readonly next_run: number | null;
  readonly last_run: LastRun | null;
  readonly runs: readonly RunInfo[];
};

export const BY_ID_ACTIONS = ["pause", "resume", "archive", "unarchive", "run", "stop", "delete"] as const;

export type AutomationAction = (typeof BY_ID_ACTIONS)[number];

export const AutomationActionSchema = Type.Unsafe<AutomationAction>(Type.Union(BY_ID_ACTIONS.map((action) => Type.Literal(action))));

export const TOOL_ACTIONS = ["create", "update", "list", ...BY_ID_ACTIONS] as const;

export type ToolAction = (typeof TOOL_ACTIONS)[number];

export const AutomationToolInput = Type.Object({
  action: Type.Unsafe<ToolAction>(Type.Union(TOOL_ACTIONS.map((action) => Type.Literal(action)))),
  id: Type.Optional(Type.String({ description: "An automation id from create or list." })),
  title: Type.Optional(Type.String({ description: "3-6 words for the automations list." })),
  prompt: Type.Optional(Type.String({ description: "What each run does; self-contained, since a run knows nothing else." })),
  cron: Type.Optional(Type.String({ description: "A 5-field cron in the user's time zone, like 0 9 * * 1-5 for 9 AM on weekdays." })),
  at: Type.Optional(Type.String({ description: "A one-off's time, ISO with a zone, like 2026-10-06T09:00:00Z." })),
  model: Type.Optional(
    Type.String({
      description:
        "In the cloud, provider/modelId; on a machine, the agent's model, like opus or gpt-6.1-sol. Leave out, or default to clear it, for the subagents model or the agent's own."
    })
  ),
  thinking: Type.Optional(ThinkingLevelSchema),
  machine: Type.Optional(Type.String({ description: "Run on this machine instead of the cloud; cloud to clear it." })),
  agent: Type.Optional(
    Type.Union([Type.Literal("claude"), Type.Literal("codex"), Type.Literal("default")], {
      description: "On a machine: the agent that runs it, claude (Claude Code) or codex (Codex); default for the machine's own."
    })
  ),
  chat: Type.Optional(Type.String({ description: "Where results are reported: main, or a side chat's session; this chat when left out." })),
  gate: Type.Optional(
    Type.String({
      description:
        "An Executor program body run before each fire, with no model: return the matching items to run, or null to skip. none to clear it."
    })
  ),
  post: Type.Optional(Type.Boolean({ description: "true: post each report as ky's own message, as written, without a reply; a card the run shows is posted just before it." })),
  createdBy: Type.Optional(Type.Union([Type.Literal("user"), Type.Literal("ky")])),
  owner: Type.Optional(
    Type.String({ description: "create, from ky's chats only: the specialist it is for, like fin, when the user asks for one of theirs; it then runs as that specialist." })
  ),
  all: Type.Optional(Type.Boolean({ description: "list: include done and archived ones." }))
});

export type AutomationToolArgs = Readonly<Static<typeof AutomationToolInput>>;

const decodeAutomation = Schema.decodeUnknownOption(StoredAutomation);

export function automationRows(rows: readonly unknown[]): AutomationRow[] {
  return rows.flatMap((raw) => {
    const stored = decodeAutomation(raw);

    if (Option.isNone(stored)) return [];
    const row = { ...stored.value, post: stored.value.post === 1 };

    // Columns no run could use, such as a model kept from before agents beside a machine, read as unset.
    if (runnerProblem(row) === undefined) return [row];

    return [row.machine === null ? { ...row, agent: null, model: null } : { ...row, model: null }];
  });
}

export function taskRows(rows: readonly unknown[]): TaskRow[] {
  return rows.flatMap((row) => {
    const stored = decodeOr(StoredTask, row, undefined);

    return stored === undefined ? [] : [{ ...stored, steps: parseOr(StepsColumn, stored.steps, []), model: decodeAgentModel(stored.model ?? null) }];
  });
}

const withNext = (said: string, next: string | undefined) => (next === undefined ? said : `${said} ${next}`);

export class NoAutomation extends Schema.TaggedError<NoAutomation>()("NoAutomation", { id: Schema.String, next: Schema.optionalKey(Schema.String) }) implements Refusable {
  get refusal(): string {
    return withNext(`No automation ${this.id}.`, this.next);
  }
}

export class WrongStatus extends Schema.TaggedError<WrongStatus>()("WrongStatus", {
  title: Schema.String,
  status: AutomationStatus,
  wanted: Schema.String,
  next: Schema.optionalKey(Schema.String)
}) implements Refusable {
  get refusal(): string {
    return withNext(`"${this.title}" is ${this.status}, not ${this.wanted}.`, this.next);
  }
}

export class AlreadyRan extends Schema.TaggedError<AlreadyRan>()("AlreadyRan", { title: Schema.String, at: Schema.Number }) implements Refusable {
  get refusal(): string {
    return `"${this.title}" ran at ${new Date(this.at).toISOString()}. Update \`at\` to run it again.`;
  }
}

export class NoRunGoing extends Schema.TaggedError<NoRunGoing>()("NoRunGoing", { title: Schema.String }) implements Refusable {
  get refusal(): string {
    return `"${this.title}" has no run going.`;
  }
}

export class NotSaved extends Schema.TaggedError<NotSaved>()("NotSaved", { problem: Schema.String }) implements Refusable {
  get refusal(): string {
    return this.problem;
  }
}

export class ModelUnavailable extends Schema.TaggedError<ModelUnavailable>()("ModelUnavailable", {
  provider: Schema.String,
  modelId: Schema.String,
  choices: Schema.String
}) implements Refusable {
  get refusal(): string {
    return `${this.provider}/${this.modelId} is not available. ${this.choices}`;
  }
}

export class CannotSchedule extends Schema.TaggedError<CannotSchedule>()("CannotSchedule", { cron: Schema.NullOr(Schema.String), why: Schema.String }) implements Refusable {
  get refusal(): string {
    return `Cannot schedule "${this.cron}": ${this.why}`;
  }
}

export class NoSuchOwner extends Schema.TaggedError<NoSuchOwner>()("NoSuchOwner", { owner: Schema.String }) implements Refusable {
  get refusal(): string {
    return `No specialist @${this.owner} to own it.`;
  }
}

export class NotItsMachine extends Schema.TaggedError<NotItsMachine>()("NotItsMachine", { owner: Schema.String, machine: Schema.String, allowed: Schema.Array(Schema.String) }) implements Refusable {
  get refusal(): string {
    if (this.owner === "ky") return `${this.machine} is a specialist's own sandbox: ky can't use it.`;

    return `@${this.owner} may not use ${this.machine}; it may use ${this.allowed.join(", ") || "no machine but the cloud"}. Only the user gives it another.`;
  }
}

export class NotAZone extends Schema.TaggedError<NotAZone>()("NotAZone", { zone: Schema.String }) implements Refusable {
  get refusal(): string {
    return `${this.zone} isn't a time zone, like Europe/Berlin.`;
  }
}
