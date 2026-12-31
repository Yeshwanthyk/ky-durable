/**
 * Server → client: every frame ky sends on the browser's socket, and every answer an ask gets back, as
 * schemas. The page checks each frame against ServerFrameSchema on receipt, and each answer against its
 * ask's schema, so nothing it shows is a cast; the worker tests, the CLI harness and Playwright decode
 * with them too (src/tests/frames.ts). Nested records the page only passes along (pi's events, task
 * rows, settings) are checked by the fields that tell them apart and typed by the server's own types.
 *
 * Only typebox and types, so Node loads it as it is, as the harness does.
 */
import type { JsonValue } from "@earendil-works/pi-ai";
import type { EntryRecord } from "@earendil-works/pi-durable";
import type { AgentEvent } from "./events";
import Type, { type Static, type TSchema } from "typebox";
import { ApprovalKindSchema, type ApprovalView, ToolPolicySchema, type ToolPolicyView } from "./approvals/contract.ts";
import { BloubSpecSchema } from "./avatars/contract.ts";
import type {
  AutomationInfo,
  ChatStates,
  ChatGptCode,
  ChatGptState,
  ChatRow,
  ClientMessage,
  DeskView,
  DreamLedgerRow,
  FileRow,
  MachineInfo,
  MemoryItem,
  MemorySearch,
  MailView,
  PeerInvite,
  PeerView,
  PostVerdicts,
  ProactivityView,
  SpendView,
  SettingsView,
  SetupView,
  SkillRow,
  SkillVersion,
  SoulVersion,
  SpecialistView,
  SubscriptionView,
  TaskLogStep,
  TaskRow,
  ZoneView
} from "./protocol";

const Text = Type.String();

const Texts = Type.Array(Text);

const States = Type.Unsafe<ChatStates>(Type.Record(Text, Text));

const PaceSchema = Type.Union([Type.Literal("quiet"), Type.Literal("balanced"), Type.Literal("eager")]);

const Event = Type.Unsafe<AgentEvent>(Type.Object({ type: Text }));

const Entry = Type.Unsafe<EntryRecord>(Type.Object({ id: Type.Number(), kind: Text }));

const Task = Type.Unsafe<TaskRow>(Type.Object({ id: Text, kind: Text, worker: Text, status: Text }));

const Machine = Type.Unsafe<MachineInfo>(Type.Object({ name: Text, online: Type.Boolean() }));

const File = Type.Unsafe<FileRow>(Type.Object({ id: Text, task: Text }));

const Chat = Type.Unsafe<ChatRow>(Type.Object({ session: Text, title: Text }));

const Skill = Type.Unsafe<SkillRow>(Type.Object({ name: Text, status: Text }));

const Automation = Type.Unsafe<AutomationInfo>(Type.Object({ id: Text, title: Text, status: Text }));

const Settings = Type.Unsafe<SettingsView>(Type.Object({ providers: Type.Array(Type.Object({ id: Text })), purposes: Type.Object({}) }));

const Setup = Type.Unsafe<SetupView>(
  Type.Object({
    repo: Type.Union([Text, Type.Null()]),
    url: Type.Union([Text, Type.Null()]),
    missing: Type.Array(Type.Object({ id: Text, name: Text, needs: Text }))
  })
);

const Specialist = Type.Unsafe<SpecialistView>(
  Type.Object({ id: Text, description: Text, brief: Type.Object({ body: Text, version: Type.Number() }) })
);

const Subscription = Type.Unsafe<SubscriptionView>(
  Type.Object({
    kind: Type.Union([Type.Literal("claude"), Type.Literal("chatgpt"), Type.Literal("github")]),
    connected: Type.Boolean(),
    expiresAt: Type.Union([Type.Number(), Type.Null()]),
    error: Type.Union([Text, Type.Null()]),
    repos: Type.Optional(Texts)
  })
);

const Json = Type.Unsafe<JsonValue>(Type.Any());

const MemoryItemSchema = Type.Unsafe<MemoryItem>(
  Type.Union([
    Type.Object({ kind: Type.Literal("memory"), id: Type.Number(), date: Text, text: Text }),
    Type.Object({ kind: Type.Literal("block"), block: Text, text: Type.Union([Text, Type.Null()]), from: Text, to: Text })
  ])
);

const Tools = Type.Array(Type.Object({ name: Text, description: Text }));

const Approval = Type.Unsafe<ApprovalView>(
  Type.Object({ id: Text, kind: ApprovalKindSchema, subject: Text, summary: Text, chat: Text, createdAt: Type.Number(), lapsedAt: Type.Optional(Type.Number()), link: Type.Optional(Text) })
);

const ToolPolicy = Type.Unsafe<ToolPolicyView>(Type.Object({ tool: Text, policy: ToolPolicySchema }));

const BriefSchema = Type.Object({
  id: Text,
  ref: Text,
  session: Type.Union([Text, Type.Null()]),
  kind: Type.Union([Type.Literal("decision"), Type.Literal("summary"), Type.Literal("draft"), Type.Literal("alert")]),
  tone: Type.Union([Type.Literal("info"), Type.Literal("review"), Type.Literal("risk"), Type.Literal("done")]),
  label: Text,
  title: Text,
  subtitle: Text,
  body: Text,
  cta: Text,
  facts: Type.Array(
    Type.Object({ label: Text, value: Text, tone: Type.Optional(Type.Literal("risk")), read: Type.Optional(Type.Number()), kept: Type.Optional(Type.Number()) })
  ),
  options: Type.Array(Type.Object({ label: Text, detail: Type.Optional(Text), reply: Type.Optional(Text) })),
  items: Type.Array(
    Type.Object({
      title: Text,
      detail: Type.Optional(Text),
      meta: Type.Optional(Text),
      body: Type.Optional(Text),
      at: Type.Optional(Text),
      end: Type.Optional(Text),
      type: Type.Optional(Type.Union([Type.Literal("drive"), Type.Literal("window")])),
      usual: Type.Optional(Type.Number())
    })
  ),
  at: Type.Number(),
  status: Type.Union([Type.Literal("open"), Type.Literal("done")]),
  answer: Type.Union([Text, Type.Null()]),
  verdict: Type.Union([Type.Literal("useful"), Type.Literal("noise"), Type.Null()]),
  reason: Type.Union([Text, Type.Null()])
});

/** Activity › Desk: today's briefs, the work map, what ky started and when it looks next. */
const Desk = Type.Unsafe<DeskView>(
  Type.Object({
    pace: PaceSchema,
    looks: Texts,
    briefs: Type.Array(BriefSchema),
    map: Type.Array(Type.Object({ id: Type.Number(), title: Text, state: Text, next: Text, by: Text, updated_at: Type.Number() })),
    starts: Type.Array(
      Type.Object({ id: Text, ref: Text, session: Text, title: Text, at: Type.Number(), verdict: Type.Union([Type.Literal("kept"), Type.Literal("discarded"), Type.Null()]) })
    ),
    next: Type.Union([Type.Object({ at: Type.Number(), why: Text }), Type.Null()])
  })
);

export const ServerFrameSchema = Type.Union([
  Type.Object({ type: Type.Literal("hello"), session: Text, tools: Tools, version: Text }),
  Type.Object({ type: Type.Literal("events"), session: Text, events: Type.Array(Event) }),
  Type.Object({ type: Type.Literal("tasks"), tasks: Type.Array(Task), machines: Type.Array(Machine), files: Type.Array(File) }),
  Type.Object({ type: Type.Literal("chats"), chats: Type.Array(Chat), main: Type.Number(), groups: Type.Optional(Type.Record(Text, Texts)), states: Type.Optional(States) }),
  Type.Object({ type: Type.Literal("skills"), skills: Type.Array(Skill) }),
  Type.Object({ type: Type.Literal("desk"), desk: Desk }),
  Type.Object({ type: Type.Literal("soul"), soul: Type.Object({ body: Text, version: Type.Number(), updated_at: Type.Number() }) }),
  Type.Object({
    type: Type.Literal("specialists"),
    specialists: Type.Array(Specialist),
    access: Type.Optional(Type.Record(Text, Type.Object({ home: Type.Union([Text, Type.Null()]), macs: Texts, tools: Type.Record(Text, ToolPolicySchema) })))
  }),
  Type.Object({ type: Type.Literal("avatars"), avatars: Type.Record(Text, BloubSpecSchema) }),
  Type.Object({
    type: Type.Literal("memory"),
    memory: Type.Object({ count: Type.Number(), newest: Type.Union([Text, Type.Null()]), items: Type.Array(MemoryItemSchema) })
  }),
  Type.Object({ type: Type.Literal("recalled"), session: Text, recalls: Type.Array(Type.Object({ entry: Type.Number(), lines: Texts })) }),
  Type.Object({ type: Type.Literal("automations"), automations: Type.Array(Automation), checkIns: Type.Boolean() }),
  Type.Object({ type: Type.Literal("settings"), settings: Settings }),
  Type.Object({ type: Type.Literal("setup"), setup: Setup }),
  Type.Object({ type: Type.Literal("subscriptions"), subscriptions: Type.Array(Subscription) }),
  Type.Object({ type: Type.Literal("executor"), executor: Type.Object({ url: Type.Union([Text, Type.Null()]), policies: Type.Array(ToolPolicy) }) }),
  Type.Object({ type: Type.Literal("tools"), tools: Tools }),
  Type.Object({ type: Type.Literal("approvals"), approvals: Type.Array(Approval) }),
  Type.Object({ type: Type.Literal("result"), id: Text, result: Json }),
  Type.Object({ type: Type.Literal("error"), id: Type.Optional(Text), message: Text })
]);

export type ServerFrame = Static<typeof ServerFrameSchema>;

/** A mail as Settings › Mail lists it. */
const MailItemSchema = Type.Object({
  id: Text,
  direction: Text,
  party: Text,
  partyName: Text,
  subject: Text,
  preview: Text,
  state: Text,
  note: Text,
  at: Type.Number()
});

/** A save the server may refuse: `{ refused }` says why; anything else in it is what it saved. */
const Refusable = Type.Object({ refused: Type.Optional(Text) });

const Refused = Type.Object({ refused: Text });

const Versions = Type.Array(Type.Object({ id: Type.Number(), action: Text, actor: Text, body: Text, created_at: Type.Number() }));

/** Settings › Proactivity: the level, the look times and the right-away number. */
const Proactivity = Type.Unsafe<ProactivityView>(
  Type.Object({ level: Type.Union([Type.Literal("off"), Type.Literal("on")]), looks: Texts, rightAway: Type.Integer(), pace: PaceSchema })
);

const Totals = { costUsd: Type.Number(), tokensIn: Type.Number(), tokensOut: Type.Number(), calls: Type.Number() };

/** Settings › Spend: today and this month, today by purpose and source, the cap, and what it held today. */
const Spend = Type.Unsafe<SpendView>(
  Type.Object({
    day: Text,
    today: Type.Object(Totals),
    month: Type.Object(Totals),
    lines: Type.Array(Type.Object({ ...Totals, purpose: Text, source: Text })),
    capUsd: Type.Union([Type.Number(), Type.Null()]),
    capped: Type.Boolean(),
    held: Type.Array(Type.Object({ work: Text, why: Text, at: Type.Number() }))
  })
);

/** Settings › Proactivity's time zone: the zone kept, whether the user pinned it, and the asking connection's. */
const Zone = Type.Unsafe<ZoneView>(
  Type.Object({ on: Type.Boolean(), zone: Type.Union([Text, Type.Null()]), pinned: Type.Boolean(), detected: Type.Union([Text, Type.Null()]) })
);

/** Activity › Last night: the latest dream's changes, checked by the fields its rows are told apart and shown by. */
const Ledger = Type.Unsafe<readonly DreamLedgerRow[]>(
  Type.Array(
    Type.Object({
      id: Type.Number(),
      kind: Type.Union([Type.Literal("skill"), Type.Literal("memory")]),
      action: Text,
      target: Text,
      absorbed_into: Type.Union([Text, Type.Null()]),
      reason: Type.Union([Text, Type.Null()]),
      at: Type.Number(),
      undone_at: Type.Union([Type.Number(), Type.Null()])
    })
  )
);

const PostVerdictsSchema = Type.Unsafe<PostVerdicts>(
  Type.Object({
    verdicts: Type.Array(Type.Object({ item: Text, text: Text, verdict: Type.Union([Type.Literal("useful"), Type.Literal("not-useful")]), reason: Type.Union([Text, Type.Null()]) })),
    useful: Type.Number(),
    judged: Type.Number()
  })
);

/** What the server answers each ask with, by the ask's message type. */
export const ANSWERS = {
  withdraw: Type.Boolean(),
  earlier: Type.Object({ entries: Type.Array(Entry), more: Type.Boolean() }),
  "set-repo": Refusable,
  "add-key": Refusable,
  "set-claude": Refusable,
  "set-github": Refusable,
  "set-executor": Refusable,
  "specialist-save": Refusable,
  "specialist-access": Refusable,
  "specialist-delete": Refusable,
  "automation-save": Refusable,
  "peer-pair": Refusable,
  "peer-remove": Refusable,
  "new-chat": Type.Object({ session: Text }),
  "skill-history": Type.Unsafe<readonly SkillVersion[]>(Versions),
  "soul-history": Type.Unsafe<readonly SoulVersion[]>(Versions),
  "specialist-history": Type.Unsafe<readonly SoulVersion[]>(Versions),
  "memory-search": Type.Unsafe<MemorySearch>(
    Type.Object({ matches: Type.Array(Type.Object({ id: Type.Number(), date: Text, text: Text })), total: Type.Number(), regex: Type.Boolean() })
  ),
  "memory-zoom": Type.Array(MemoryItemSchema),
  "task-steps": Type.Unsafe<readonly TaskLogStep[]>(Type.Array(Type.Object({ seq: Type.Number(), text: Text }))),
  "github-repos": Type.Union([Type.Object({ repos: Texts }), Refused]),
  "chatgpt-login": Type.Union([Type.Unsafe<ChatGptCode>(Type.Object({ userCode: Text, verificationUrl: Text, loginId: Text })), Refused]),
  "chatgpt-poll": Type.Unsafe<ChatGptState>(Type.Union([Type.Literal("pending"), Type.Literal("done"), Type.Object({ error: Text })])),
  "peer-list": Type.Unsafe<PeerView[]>(Type.Array(Type.Object({ name: Text, address: Text, state: Text }))),
  "peer-invite": Type.Union([Type.Unsafe<PeerInvite>(Type.Object({ address: Text, code: Text })), Refused]),
  "mail-view": Type.Unsafe<MailView>(
    Type.Object({
      address: Type.Union([Text, Type.Null()]),
      held: Type.Array(MailItemSchema),
      recent: Type.Array(MailItemSchema),
      allowed: Texts
    })
  ),
  "mail-approve": Refusable,
  "mail-discard": Refusable,
  "approval-decide": Refusable,
  "set-tool-policy": Type.Null(),
  "mail-disallow": Refusable,
  proactivity: Proactivity,
  "set-proactivity": Proactivity,
  "set-looks": Proactivity,
  "set-right-away": Proactivity,
  "set-pace": Proactivity,
  desk: Desk,
  "judge-start": Type.Union([Desk, Refused]),
  "track-item": Type.Union([Desk, Refused]),
  "brief-act": Type.Union([Desk, Refused]),
  "brief-rate": Type.Union([Desk, Refused]),
  "look-now": Desk,
  spend: Spend,
  "set-spend-cap": Type.Union([Spend, Refused]),
  zone: Zone,
  "set-zone": Zone,
  "push-key": Text,
  "push-subscribe": Type.Null(),
  "push-unsubscribe": Type.Null(),
  watching: Type.Null(),
  "dream-ledger": Ledger,
  "post-verdict": Type.Union([PostVerdictsSchema, Refused]),
  "post-verdicts": PostVerdictsSchema,
  "dream-undo": Text
} satisfies { readonly [Type in ClientMessage["type"]]?: TSchema };

/** A message type the page asks with: one whose answer it waits for. */
export type Ask = keyof typeof ANSWERS;

/** What an ask of `Type` is answered with. */
export type Answer<Type extends Ask> = Static<(typeof ANSWERS)[Type]>;
