import type { UserInput } from "@earendil-works/pi-durable";
import { memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, type ComponentProps, type RefObject } from "react";
import { createRoot } from "react-dom/client";
import { imageSupport } from "./files/media";
import type { SettingsView, TaskRow } from "./protocol";
import { type Activity, currentActivity, toolLabels } from "./ui/activity";
import { FilesContext } from "./ui/Attachments";
import { AutomationsContext, RoutinesContext } from "./ui/Automations";
import { SendTaskContext } from "./ui/change-review";
import type { CardAnswer } from "./cards/contract";
import type { BlobVariantId } from "./ui/blob-catalog";
import { ChatThread } from "./ui/ChatThread";
import { CommandPalette } from "./ui/CommandPalette";
import { isQueued, isReturned, isWaiting, type Outgoing, sendingMessage, type Upload } from "./outbox";
import { paletteCommands } from "./ui/commands";
import type { Mentionable } from "./chat-kit/Composer";
import { ComposerDock } from "./ui/ComposerDock";
import { ExecutorContext } from "./ui/Executor";
import { ApprovalsContext, decisionsWaiting, useNeedingYou } from "./ui/Approvals";
import { DeskPage } from "./ui/desk/DeskPage";
import { MailContext } from "./ui/Mail";
import { ProactivityContext, usePushUpkeep, useZoneUpkeep } from "./ui/Proactivity";
import { SpendContext } from "./ui/Spend";
import { LedgerContext } from "./ui/LastNight";
import { askingChats, chatMark } from "./ui/chat-marks";
import { DeskContext, openBriefCount } from "./ui/Desk";
import { VerdictContext } from "./ui/PostVerdict";
import { PeerContext } from "./ui/Peers";
import { OnlineContext } from "./ui/online";
import { LightboxProvider } from "./ui/Lightbox";
import { TaskStepsContext } from "./ui/Timeline";
import { useShownCrew } from "./ui/Crew";
import { crewOf, NO_CREW, sameCrew } from "./ui/crew-of";
import { MAIN_SESSION, mainModelName, NAME, openChat, whoSub, withChanges, workingCount } from "./ui/open-chat";
import { type ConnectionKind, CONNECTION_LABEL } from "./connection";
import { Panel, type Theme } from "./ui/Panel";
import { PanelSlot } from "./ui/PanelSlot";
import { backgroundLine, isLive } from "./ui/task-progress";
import type { PendingImage } from "./ui/pick-images";
import { RoutineList } from "./ui/RoutineList";
import { Sidebar } from "./ui/Sidebar";
import { Topbar } from "./ui/Topbar";
import { sentTexts } from "./ui/turns";
import { useDraft, useReloadOnDeploy } from "./ui/use-draft";
import { useNow } from "./ui/use-now";
import type { Visit } from "./ui/thread-marks";
import { useSeen } from "./ui/use-seen";
import { SettingsNavContext, usePanel, type PanelState } from "./ui/use-panel";
import { Artifacts } from "./ui/Artifacts";
import { SkillsPage as Skills } from "./ui/SkillsPage";
import { type ArtifactKind, type SkillFilter, useSessionRoute } from "./ui/use-session-route";
import { useWide, wide } from "./ui/layout";
import { useShell, type Shell } from "./ui/use-shell";
import { shallow, useSame, useStableCallback } from "./ui/use-stable";
import { restoreAccent } from "./ui/use-accent";
import { useTheme } from "./ui/use-theme";
import { AvatarsContext } from "./ui/Bloub";
import { type FirstRunTarget, type SetUp, SOUL_INTERVIEW, Welcome } from "./ui/Welcome";
import { usePiSession } from "./use-pi-session";
import "./styles.css";
import "./chat-kit/chat.css";
import "./ui/chat-content.css";
import "./ui/shell.css";
import "./ui/phone.css";
import "./ui/kit/kit.css";
import "./ui/kit/settings.css";
import "./ui/kit/approvals.css";
import "./ui/kit/rows.css";
import "./ui/desk/desk.css";
import "./ui/desk/front.css";

/** ky's own blob, ink on light and cream on dark; subagents get one from their name. */
const KY_BLOB: Record<Theme, BlobVariantId> = { light: "squircle-encre", dark: "squircle-creme" };

const speakerBlob = (subagent: TaskRow | undefined, theme: Theme) => (subagent ? undefined : KY_BLOB[theme]);

/** One empty list, so a prop that falls back to none keeps its identity. */
const NONE: readonly never[] = [];

/** What a specialist's "New avatar" asks ky: the make-avatar skill does the rest, in chat. */
const avatarRequest = (id: string) =>
  `Design a new avatar for @${id}, from what its brief says it does. Show me three options, then save the one I pick.`;

// The heavy parts, memoised here so a render of the page that leaves their props alone skips them:
// each streamed token, each tick, and anything else the page re-renders for.
const TopbarMemo = memo(Topbar);

const ChatThreadMemo = memo(ChatThread);

const PanelMemo = memo(Panel);

// The chats list, with its own clock: its "5m ago" labels need no more than the 30-second one.
const ChatsSidebar = memo(function ChatsSidebar(props: Omit<ComponentProps<typeof Sidebar>, "now">) {
  const now = useNow();

  return <Sidebar {...props} now={now} />;
});

/** What ky made, over the chat, with its own clock for "Yesterday" and the like. */
function ArtifactsPage({ kind, tasks, onKind, onChats }: { kind: ArtifactKind; tasks: Ky["tasks"]; onKind: (kind: ArtifactKind) => void; onChats: () => void }) {
  const now = useNow();
  const titles = useMemo(() => new Map(tasks.map((task) => [task.id, task.title])), [tasks]);

  return <Artifacts kind={kind} titles={titles} now={now} onKind={onKind} onChats={onChats} />;
}

/** ky's skills and kits, over the chat, with their own clock for "changed 2d ago". */
function SkillsPage({ filter, ky, onFilter, onChats }: { filter: SkillFilter; ky: Ky; onFilter: (filter: SkillFilter) => void; onChats: () => void }) {
  const now = useNow();

  return <Skills filter={filter} skills={ky.skills} now={now} onFilter={onFilter} onChats={onChats} onChange={ky.changeSkill} onHistory={ky.skillHistory} />;
}

/** Why the attached images can't go to this session's model, if they can't. */
function whyCantSee(images: readonly PendingImage[], settings: SettingsView | null, talksToMain: boolean) {
  if (images.length === 0 || !settings) return null;

  return imageSupport(settings, talksToMain ? "main" : "worker");
}

// Not whether the socket is open: a message sent offline waits and goes when it opens (src/use-pi-session.ts).
const canSend = (reading: number, cantSee: string | null) => reading === 0 && !cantSee;

/** A live task whose clock is running; a queued one that has not started shows no time to tick. */
const clockRunning = (task: TaskRow) => isLive(task) && task.started_at !== null;

const sameActivity = (a: Activity | null, b: Activity | null) =>
  a === b || (a !== null && b !== null && a.icon === b.icon && a.label === b.label);

type Ky = ReturnType<typeof usePiSession>;

/** What is set up, for the first-run cards and the pills. */
function setUp({ settings, executor, soul, machines, subscriptions }: Ky): SetUp {
  const connected = (kind: "claude" | "chatgpt") => subscriptions.some((each) => each.kind === kind && each.connected);

  return {
    known: [settings, executor, soul].every((each) => each !== null),
    onlyProvider: settings && onlyProvider(settings),
    machines: machines.length > 0,
    claude: connected("claude"),
    chatgpt: connected("chatgpt"),
    executor: Boolean(executor?.url),
    soul: Number(soul?.version) > 1
  };
}

/** The main chat's provider while Workers AI is the only one there is. */
function onlyProvider({ providers }: SettingsView): string | null {
  const [only] = providers.filter((each) => providers.length === 1 && each.id === "workers-ai");

  return only?.name ?? null;
}

/** What the open chat looks like, worked out once per render for every part of the page. */
function describe(ky: Ky, session: string, theme: Theme) {
  const open = openChat(session, ky.chats, ky.tasks);

  return {
    session,
    theme,
    open,
    connected: ky.status === "open",
    mainModel: mainModelName(ky.settings),
    working: workingCount(ky.tasks),
    background: backgroundLine(ky.tasks),
    variantId: speakerBlob(open.subagent, theme),
    setUp: setUp(ky)
  };
}

type View = ReturnType<typeof describe>;

/** How the connection is doing, in words, and why it is down. */
type Status = { readonly label: string; readonly connected: boolean; readonly kind: ConnectionKind };

/** What every part of the page is drawn from. */
type Parts = {
  ky: Ky;
  view: View;
  status: Status;
  panel: PanelState;
  shell: Shell;
  setTheme: (theme: Theme) => void;
  /** When the user last saw the open chat, for its New divider. */
  visit: Visit;
  /** Opens the Skills page, from the sidebar or the command palette. */
  onSkillsPage: () => void;
  /** Opens the Desk page, from the sidebar or a chat's approvals. */
  onDeskPage: () => void;
  onSendDraft: (input: UserInput, uploads: readonly Upload[]) => void;
};

/** The approvals and what a tap does, for a chat's cards and the Desk's deck alike. */
function useApprovals(ky: Ky, onOpenDesk: () => void) {
  const waiting = useMemo(() => decisionsWaiting(ky.acts), [ky.acts]);

  return useMemo(
    () => ({ approvals: ky.approvals, onDecide: ky.approvalActions.onDecide, waiting, onOpenDesk }),
    [ky.approvals, ky.approvalActions, waiting, onOpenDesk]
  );
}

/** What the page can do to the draft from outside the composer: put a suggested ask in it. */
type DraftHandle = { readonly pick: (prompt: string) => void };

type DraftDockProps = {
  session: string;
  handle: RefObject<DraftHandle | null>;
  run: ComponentProps<typeof ComposerDock>["session"];
  settings: SettingsView | null;
  connected: boolean;
  /** The browser has no network, rather than ky being out of reach. */
  offline: boolean;
  talksToMain: boolean;
  mentions: readonly Mentionable[];
  group: boolean;
  /** What the user sent in this chat, oldest first. */
  history: readonly string[];
  /** A newer deploy is serving; reload unless that would throw the draft away. */
  updated: boolean;
  queue: readonly Outgoing[];
  /** Messages written offline, waiting for the connection. */
  waiting: readonly Outgoing[];
  /** Changes made offline, waiting for the connection. */
  changes: number;
  /** Queued messages ky gave back, as Stop does, for the composer to take in. */
  returned: readonly Outgoing[];
  onSend: (input: UserInput, uploads: readonly Upload[]) => void;
  onStop: () => void;
  /** Stop the step ky is on, so the queue goes in now. */
  onSteer: () => void;
  /** Take a queued message back; false once pi has placed it. */
  onWithdraw: (operationId: string) => Promise<boolean>;
  /** The composer has taken in these returned messages. */
  onReturned: (operationIds: ReadonlySet<string>) => void;
};

/**
 * Messages ky gave back go into the composer, oldest first and above what is there, so nothing the
 * user sent is lost: Stop, or a run that ended with them still queued, hands them back to edit or send.
 */
function useTakeReturned(returned: readonly Outgoing[], restore: (input: UserInput) => void, onReturned: (operationIds: ReadonlySet<string>) => void) {
  const taken = useRef(new Set<string>());

  useEffect(() => {
    const fresh = returned.filter((item) => !taken.current.has(item.operationId));

    if (fresh.length === 0) return;

    for (const item of fresh) taken.current.add(item.operationId);

    // Each restore goes above the draft, so the newest goes first and the oldest ends on top.
    for (const item of [...fresh].reverse()) restore(item.input);
    onReturned(new Set(fresh.map((item) => item.operationId)));
  }, [returned, restore, onReturned]);
}

/** Edit takes a queued message back into the composer, first out of the queue so it never goes in twice; delete just takes it back. */
function useQueueActions(onWithdraw: (operationId: string) => Promise<boolean>, restore: (input: UserInput, uploads?: readonly Upload[]) => void) {
  const onEdit = async (item: Outgoing) => {
    if (await onWithdraw(item.operationId)) restore(item.input, item.uploads);
  };

  const onDelete = async (item: Outgoing) => {
    await onWithdraw(item.operationId);
  };

  return { onEdit, onDelete };
}

type DraftSender = Pick<DraftDockProps, "session" | "settings" | "talksToMain" | "onSend">;

/** The chat's draft and how it goes. */
function useDraftSender({ session, settings, talksToMain, onSend }: DraftSender) {
  const draft = useDraft(session);
  const cantSee = whyCantSee(draft.images, settings, talksToMain);
  // A video's frames go only to a model that reads images; its tag still names the video.
  const seesImages = settings === null || imageSupport(settings, talksToMain ? "main" : "worker") === null;

  const submit = () => {
    const taken = canSend(draft.reading, cantSee) ? draft.take(seesImages) : null;

    if (taken !== null) onSend(taken.input, taken.uploads);
  };

  return { draft, cantSee, submit };
}

// Sends a voice note once it has gone up. It is outside the pages, so a note sent just before opening Desk or Skills goes too.
const SendWhenReady = memo(function SendWhenReady(props: DraftSender) {
  const { draft, submit } = useDraftSender(props);
  const send = useStableCallback(submit);
  const { sendWhenReady, setSendWhenReady, imageError } = draft;
  // A clip waiting offline goes up with the message, so it doesn't hold the send.
  const ready = draft.reading === 0 && draft.clips.every((clip) => clip.file !== null || clip.waiting === true);

  useEffect(() => {
    if (!sendWhenReady || !ready) return;
    setSendWhenReady(false);

    // Something didn't attach: the error says so, and the user decides, rather than the words going without it.
    if (imageError === null) send();
  }, [sendWhenReady, setSendWhenReady, imageError, ready, send]);

  return null;
});

// The composer and its draft. The draft lives here rather than in App, so a keystroke renders only this.
const DraftDock = memo(function DraftDock({ session, handle, run, settings, connected, offline, talksToMain, mentions, group, history, updated, queue, waiting, changes, returned, onSend, onStop, onSteer, onWithdraw, onReturned }: DraftDockProps) {
  const { draft, cantSee, submit } = useDraftSender({ session, settings, talksToMain, onSend });

  useImperativeHandle(handle, () => ({ pick: draft.pick }), [draft.pick]);
  useReloadOnDeploy(updated);
  useTakeReturned(returned, draft.restore, onReturned);

  const { onEdit, onDelete } = useQueueActions(onWithdraw, draft.restore);

  return (
    <ComposerDock
      session={run}
      queue={queue}
      waiting={waiting}
      changes={changes}
      draft={draft}
      cantSee={cantSee}
      connected={connected}
      offline={offline}
      talksToMain={talksToMain}
      mentions={mentions}
      group={group}
      history={history}
      onSubmit={submit}
      onStop={onStop}
      onSteer={onSteer}
      onEdit={onEdit}
      onDelete={onDelete}
    />
  );
});

// The topbar, with props that keep their identity while nothing in them changes.
function StageTop({ ky, view, status, panel, shell }: Parts) {
  const { open } = view;
  const members = ky.groups[view.session] ?? NONE;

  const activity = useSame(
    useMemo(
      () =>
        currentActivity({
          running: ky.running,
          live: ky.live,
          tools: ky.tools,
          messages: ky.messages,
          retrying: ky.retry !== null
        }),
      [ky.running, ky.live, ky.tools, ky.messages, ky.retry]
    ),
    sameActivity
  );

  // Only ky's own chats have specialists working for them.
  const crew = useShownCrew(
    useSame(
      useMemo(() => (open.talksToMain ? crewOf(ky.tasks, view.session, members) : NO_CREW), [open.talksToMain, ky.tasks, view.session, members]),
      sameCrew
    ),
    view.session
  );

  const who = useMemo(() => ({ talksToMain: open.talksToMain, speaker: open.speaker }), [open.talksToMain, open.speaker]);
  const { openSession } = shell;
  const onOpenDrawer = useStableCallback(shell.showChats);
  const drawer = useMemo(() => ({ open: shell.drawerOpen, onOpen: onOpenDrawer }), [shell.drawerOpen, onOpenDrawer]);
  const onBack = useCallback(() => openSession(MAIN_SESSION), [openSession]);

  const pill = useMemo(
    () => ({ whoRef: panel.whoRef, open: panel.open, shown: panel.shown, toggle: panel.toggle }),
    [panel.whoRef, panel.open, panel.shown, panel.toggle]
  );

  const setMembers = useStableCallback((next: string[]) => ky.setMembers(view.session, next));

  const group = useMemo(
    () => (open.talksToMain ? { members, specialists: ky.specialists, onChange: setMembers } : undefined),
    [open.talksToMain, members, ky.specialists, setMembers]
  );

  return (
    <TopbarMemo
      open={who}
      variantId={view.variantId}
      running={ky.running}
      status={status}
      sub={whoSub(crew.line, open.where, view.background, view.working, view.mainModel)}
      activity={activity}
      drawer={drawer}
      onBack={onBack}
      panel={pill}
      updated={ky.updated}
      group={group}
      crew={crew}
      onNewChat={shell.startChat}
      creating={shell.creating}
    />
  );
}

// The chat: the topbar, the thread, and the composer.
/**
 * Where each outgoing message shows: one on its way in the thread at once, one waiting behind the
 * run in the queue, and one ky gave back in the composer.
 */
function useOutboxParts(outbox: readonly Outgoing[]) {
  const waiting = useSame(
    useMemo(() => outbox.filter(isWaiting), [outbox]),
    shallow
  );

  const queue = useSame(
    useMemo(() => outbox.filter(isQueued), [outbox]),
    shallow
  );

  const sending = useSame(
    useMemo(() => outbox.filter((item) => !isQueued(item) && !isReturned(item) && !isWaiting(item)), [outbox]),
    shallow
  );

  const returned = useSame(
    useMemo(() => outbox.filter(isReturned), [outbox]),
    shallow
  );

  return { queue, waiting, sending, returned };
}

function Stage(parts: Parts) {
  const { ky, view, panel, visit, onDeskPage, onSendDraft } = parts;
  const { open, variantId } = view;
  const composer = useRef<DraftHandle>(null);

  const { queue, waiting, sending, returned } = useOutboxParts(ky.outbox);

  const messages = useMemo(
    () => (sending.length === 0 ? ky.messages : [...ky.messages, ...sending.map(sendingMessage)]),
    [ky.messages, sending]
  );

  const thread = useMemo(
    () => ({ messages, live: ky.live, running: ky.running, tools: ky.tools, answers: ky.answers, earlier: ky.earlier, before: ky.before }),
    [messages, ky.live, ky.running, ky.tools, ky.answers, ky.earlier, ky.before]
  );

  const kept = useSame(view.setUp, shallow);
  const onPick = useCallback((prompt: string) => composer.current?.pick(prompt), []);

  const onGo = useStableCallback((target: FirstRunTarget) =>
    target === "soul" ? ky.submit(SOUL_INTERVIEW) : panel.openSection(target)
  );

  const welcome = useMemo(
    () => (
      <Welcome
        kind={open.kind}
        speaker={open.speaker}
        variantId={variantId}
        running={ky.running}
        connected={view.connected}
        setUp={kept}
        onPick={onPick}
        onGo={onGo}
      />
    ),
    [open.kind, open.speaker, variantId, ky.running, view.connected, kept, onPick, onGo]
  );

  const run = useMemo(
    () => ({ retry: ky.retry, queued: ky.queued, error: ky.error, running: ky.running }),
    [ky.retry, ky.queued, ky.error, ky.running]
  );

  // Kept while the chat's sent messages are the same, so a streamed token does not render the composer.
  const history = useSame(
    useMemo(() => sentTexts(ky.messages), [ky.messages]),
    shallow
  );

  const onSend = useStableCallback((input: UserInput, card?: CardAnswer) => ky.submit(input, card));

  const approvals = useApprovals(ky, onDeskPage);

  return (
    <section className="stage" aria-label="Chat">
      <StageTop {...parts} />

      <div className="chat chat-surface">
        <ApprovalsContext.Provider value={approvals}>
        <VerdictContext.Provider value={ky.verdictActions}>
        <ChatThreadMemo chat={view.session} session={thread} onEarlier={ky.loadEarlier} welcome={welcome} recalled={ky.recalled} speaker={open.speaker} variantId={variantId} onReply={onSend} visit={visit} />
        </VerdictContext.Provider>
        </ApprovalsContext.Provider>
        <DraftDock
          session={view.session}
          handle={composer}
          run={run}
          settings={ky.settings}
          connected={view.connected}
          offline={ky.connection === "offline"}
          talksToMain={open.talksToMain}
          mentions={open.talksToMain ? ky.specialists : NONE}
          group={open.talksToMain && (ky.groups[view.session]?.length ?? 0) > 0}
          history={history}
          updated={ky.updated}
          queue={queue}
          waiting={waiting}
          changes={ky.acts.length}
          returned={returned}
          onSend={onSendDraft}
          onStop={ky.abort}
          onSteer={ky.steerNow}
          onWithdraw={ky.withdraw}
          onReturned={ky.takeReturned}
        />
      </div>
    </section>
  );
}

/** The automations' context: the list, what a form offers, and the actions; for the panel and a routine's page. */
function useAutomations(ky: Ky) {
  const providers = ky.settings?.providers ?? NONE;

  return useMemo(
    () => ({
      automations: ky.automations,
      providers,
      machines: ky.machines,
      specialists: ky.specialists,
      chats: ky.chats,
      onAction: ky.changeAutomation,
      onSave: ky.saveAutomation,
      checkIns: ky.checkIns,
      onCheckIns: ky.setCheckIns
    }),
    [ky.automations, providers, ky.machines, ky.specialists, ky.chats, ky.changeAutomation, ky.saveAutomation, ky.checkIns, ky.setCheckIns]
  );
}

// The Routines page over the chat, with its own clock: a live run's time ticks each second.
function RoutineStage({ open, ky, onOpen, onChats }: { open: string; ky: Ky; onOpen: (id: string) => void; onChats: () => void }) {
  const automations = useAutomations(ky);
  const going = ky.automations.some((each) => each.runs[0]?.status === "working" || each.runs[0]?.status === "queued");
  const now = useNow(going);

  return (
    <AutomationsContext.Provider value={automations}>
      <ProactivityContext.Provider value={ky.proactivityActions}>
        <RoutineList open={open} tasks={ky.tasks} now={now} onOpen={onOpen} onChats={onChats} />
      </ProactivityContext.Provider>
    </AutomationsContext.Provider>
  );
}

// The Desk page over the chat, with its own clock and what its parts read: the approvals of every chat, last
// night's changes and the Desk's work.
function DeskStage({ ky, shell, onDeskPage, initialBrief }: Parts & { initialBrief: string }) {
  const now = useNow();
  const approvals = useApprovals(ky, onDeskPage);
  const asking = useMemo(() => askingChats(ky.states, MAIN_SESSION, ky.chats), [ky.states, ky.chats]);

  return (
    <ApprovalsContext.Provider value={approvals}>
      <LedgerContext.Provider value={ky.ledgerActions}>
        <DeskContext.Provider value={ky.deskActions}>
          <DeskPage now={now} initialBrief={initialBrief} asking={asking} onOpen={shell.openSession} onChats={shell.showChats} />
        </DeskContext.Provider>
      </LedgerContext.Provider>
    </ApprovalsContext.Provider>
  );
}

// ky's panel, activity, skills, soul and memory, and settings, in its slot. It keeps its own
// clock, so a running task's timer ticks the panel each second and not the whole page.
function KyPanel({ ky, view, status, panel, shell, setTheme, onDesk }: Parts & { onDesk: boolean }) {
  const now = useNow(panel.open && ky.tasks.some(clockRunning));
  const { setOpen, openSection, setPage } = panel;
  const onClose = useCallback(() => setOpen(false), [setOpen]);
  const running = useMemo(() => toolLabels(ky.tools, ky.messages), [ky.tools, ky.messages]);

  const automations = useAutomations(ky);

  const executor = useMemo(() => ({ view: ky.executor, actions: ky.executorActions }), [ky.executor, ky.executorActions]);
  const nav = useMemo(() => ({ page: panel.page, go: setPage, openSection }), [panel.page, setPage, openSection]);

  const memoryActions = useMemo(
    () => ({ onSearch: ky.searchMemory, onZoom: ky.zoomMemory, onForget: ky.forgetMemory }),
    [ky.searchMemory, ky.zoomMemory, ky.forgetMemory]
  );

  const specialistActions = useMemo(
    () => ({
      onSave: ky.saveSpecialist,
      onAccess: ky.changeAccess,
      onDelete: ky.deleteSpecialist,
      onBrief: ky.changeBrief,
      onHistory: ky.briefHistory,
      onAvatar: (id: string) => ky.submit(avatarRequest(id)),
      onAsk: (id: string, text: string) => ky.submit(`@${id} ${text}`)
    }),
    [ky.saveSpecialist, ky.changeAccess, ky.deleteSpecialist, ky.changeBrief, ky.briefHistory, ky.submit]
  );

  const subscriptions = useMemo(
    () => ({ views: ky.subscriptions, actions: ky.subscriptionActions }),
    [ky.subscriptions, ky.subscriptionActions]
  );

  const keyActions = useMemo(() => ({ onAdd: ky.addKey, onRemove: ky.removeKey }), [ky.addKey, ky.removeKey]);

  return (
    <PanelSlot panel={panel}>
      <AutomationsContext.Provider value={automations}>
        <ExecutorContext.Provider value={executor}>
          <PeerContext.Provider value={ky.peerActions}>
          <MailContext.Provider value={ky.mailActions}>
          <ProactivityContext.Provider value={ky.proactivityActions}>
          <LedgerContext.Provider value={ky.ledgerActions}>
          <DeskContext.Provider value={ky.deskActions}>
          <SpendContext.Provider value={ky.spendActions}>
          <VerdictContext.Provider value={ky.verdictActions}>
            <SettingsNavContext.Provider value={nav}>
              <TaskStepsContext.Provider value={ky.taskSteps}>
                <PanelMemo
                  name={NAME}
                  variantId={KY_BLOB[view.theme]}
                  active={ky.running || view.working > 0}
                  status={status}
                  model={view.mainModel}
                  tasks={ky.tasks}
                  machines={ky.machines}
                  running={running}
                  catalog={ky.catalog}
                  session={view.session}
                  onDesk={onDesk}
                  now={now}
                  settings={ky.settings}
                  setup={ky.setup}
                  soul={ky.soul}
                  memory={ky.memory}
                  memoryActions={memoryActions}
                  specialists={ky.specialists}
                  specialistAccess={ky.specialistAccess}
                  specialistActions={specialistActions}
                  subscriptions={subscriptions}
                  theme={view.theme}
                  onTheme={setTheme}
                  onSetModel={ky.setModel}
                  onSoulChange={ky.changeSoul}
                  onSoulHistory={ky.soulHistory}
                  onOpen={shell.openSession}
                  onStop={ky.stopTask}
                  onStopAll={ky.stopAll}
                  onSetMachine={ky.setMachine}
                  onSetRepo={ky.setRepo}
                  keyActions={keyActions}
                  onClose={onClose}
                  tab={panel.tab}
                  onTab={panel.setTab}
                />
              </TaskStepsContext.Provider>
            </SettingsNavContext.Provider>
          </VerdictContext.Provider>
          </SpendContext.Provider>
          </DeskContext.Provider>
          </LedgerContext.Provider>
          </ProactivityContext.Provider>
          </MailContext.Provider>
          </PeerContext.Provider>
        </ExecutorContext.Provider>
      </AutomationsContext.Provider>
    </PanelSlot>
  );
}

// ⌘K, mounted only while it is open, with its own clock for its "5m ago" hints.
function Palette({ ky, view, panel, shell, setTheme, onSkillsPage }: Parts) {
  const now = useNow();

  return (
    <CommandPalette
      onClose={() => shell.setPaletteOpen(false)}
      commands={paletteCommands({
        session: view.session,
        main: view.open.main,
        chats: ky.chats,
        tasks: ky.tasks,
        now,
        theme: view.theme,
        working: view.working,
        openSession: shell.openSession,
        startChat: shell.startChat,
        openPanel: panel.openTab,
        openSkills: onSkillsPage,
        setTheme,
        stopAll: ky.stopAll,
        sidebarShown: wide() ? !shell.sidebarHidden : shell.drawerOpen,
        toggleSidebar: shell.toggleSidebar
      })}
    />
  );
}

/** usePanel's handlers, each one function for the page's life, so memoised parts handed them skip renders. */
function useStablePanel(panel: PanelState): PanelState {
  const setOpen = useStableCallback(panel.setOpen);
  const toggle = useStableCallback(panel.toggle);
  const openTab = useStableCallback(panel.openTab);
  const openSection = useStableCallback(panel.openSection);

  return { ...panel, setOpen, toggle, openTab, openSection };
}

/** useShell's handlers, likewise. */
function useStableShell(shell: Shell): Shell {
  const openSession = useStableCallback(shell.openSession);
  const startChat = useStableCallback(shell.startChat);

  return { ...shell, openSession, startChat };
}

function App() {
  const route = useSessionRoute();
  const { session, go } = route;
  const [theme, setTheme] = useTheme();
  const rawPanel = usePanel();
  const ky = usePiSession(session);
  usePushUpkeep(ky.proactivityActions, session);
  useZoneUpkeep(ky.proactivityActions);
  const shell = useStableShell(useShell(session, go, rawPanel, ky.newChat));
  const panel = useStablePanel(rawPanel);
  const view = describe(ky, session, theme);
  const kind = ky.connection;
  const label = withChanges(CONNECTION_LABEL[kind], ky.acts.length);
  const status = useMemo(() => ({ label, connected: kind === "open", kind }), [label, kind]);
  const { setPaletteOpen } = shell;
  const onSearch = useCallback(() => setPaletteOpen(true), [setPaletteOpen]);

  const times = useMemo(
    () => Object.fromEntries([[MAIN_SESSION, ky.mainUpdatedAt], ...ky.chats.map((chat) => [chat.session, chat.updated_at])]),
    [ky.chats, ky.mainUpdatedAt]
  );

  const { unread, visit } = useSeen(session, times);

  const onSkillsPage = useStableCallback(() => {
    // Below the wide layout the panel covers the page, so it steps aside.
    if (!wide()) panel.setOpen(false);
    route.showSkills("all");
  });

  const onDeskPage = useStableCallback(() => {
    if (!wide()) panel.setOpen(false);
    shell.setDrawerOpen(false);
    route.showDesk();
  });

  const onArtifactsPage = useStableCallback(() => {
    shell.setDrawerOpen(false);
    route.showArtifacts("all");
  });

  const onSidebarSkills = useStableCallback(() => {
    shell.setDrawerOpen(false);
    route.showSkills("all");
  });

  const onRoutinePage = useStableCallback(() => {
    shell.setDrawerOpen(false);
    route.showRoutine("");
  });

  const onRoutine = useStableCallback((id: string) => {
    if (!wide()) panel.setOpen(false);
    route.showRoutine(id);
  });

  const besideChat = useWide();
  const offline = useMemo(() => decisionsWaiting(ky.acts), [ky.acts]);
  const needing = useNeedingYou(ky.approvals, offline);
  const deskWaiting = needing.length + askingChats(ky.states, MAIN_SESSION, ky.chats).length + openBriefCount(ky.desk);

  // Kept while nothing it reads changes, or the sidebar would redraw with every token.
  const mark = useCallback(
    (chat: string) => chatMark(chat, { states: ky.states, approvals: needing, tasks: ky.tasks, machines: ky.machines }),
    [ky.states, needing, ky.tasks, ky.machines]
  );

  const onSendDraft = useStableCallback((input: UserInput, uploads: readonly Upload[]) => ky.submit(input, undefined, uploads));

  const routines = useMemo(() => ({ automations: ky.automations, onAction: ky.changeAutomation, onOpen: onRoutine }), [ky.automations, ky.changeAutomation, onRoutine]);

  const parts: Parts = { ky, view, status, panel, shell, setTheme, visit, onSkillsPage, onDeskPage, onSendDraft };

  return (
    <OnlineContext.Provider value={view.connected}>
    <AvatarsContext.Provider value={ky.avatars}>
      <FilesContext.Provider value={ky.files}>
        <SendTaskContext.Provider value={ky.sendTask}>
          <LightboxProvider>
            <div
              className="shell"
              data-panel={panel.open}
              data-panel-closing={panel.closing}
              data-drawer={shell.drawerOpen}
              data-sidebar={shell.sidebarHidden ? "hidden" : undefined}
            >
              {/* Closed, the drawer is only off screen: inert keeps Tab and screen readers out of it. */}
              <div className="sidebar-slot" inert={!besideChat && !shell.drawerOpen}>
                <ChatsSidebar
                  chats={ky.chats}
                  session={session}
                  main={MAIN_SESSION}
                  mainUpdatedAt={ky.mainUpdatedAt}
                  mark={mark}
                  unread={unread}
                  onOpen={shell.openSession}
                  onNew={shell.startChat}
                  onSearch={onSearch}
                  onArchive={ky.archiveChat}
                  onRename={ky.renameChat}
                  creating={shell.creating}
                  artifacts={route.artifacts !== null}
                  onArtifacts={onArtifactsPage}
                  skills={route.skills !== null}
                  onSkills={onSidebarSkills}
                  automations={ky.automations}
                  routine={route.routine !== null}
                  onRoutine={onRoutinePage}
                  desk={route.desk !== null}
                  onDesk={onDeskPage}
                  waiting={deskWaiting}
                />
              </div>
              {/* Always there so it can fade with the drawer; closed, it lets every click through. */}
              <div className="scrim" aria-hidden onClick={() => shell.setDrawerOpen(false)} />

              <RoutinesContext.Provider value={routines}>
                {route.artifacts !== null ? (
                  <ArtifactsPage kind={route.artifacts} tasks={ky.tasks} onKind={route.showArtifacts} onChats={shell.showChats} />
                ) : route.skills !== null ? (
                  <SkillsPage filter={route.skills} ky={ky} onFilter={route.showSkills} onChats={shell.showChats} />
                ) : route.routine !== null ? (
                  <RoutineStage open={route.routine} ky={ky} onOpen={route.showRoutine} onChats={shell.showChats} />
                ) : route.desk !== null ? (
                  <DeskStage key={route.desk.visit} {...parts} initialBrief={route.desk.brief} />
                ) : (
                  <Stage {...parts} />
                )}
              </RoutinesContext.Provider>
              <SendWhenReady session={view.session} settings={ky.settings} talksToMain={view.open.talksToMain} onSend={onSendDraft} />
              <KyPanel {...parts} onDesk={route.desk !== null} />
              {shell.paletteOpen ? <Palette {...parts} /> : null}
            </div>
          </LightboxProvider>
        </SendTaskContext.Provider>
      </FilesContext.Provider>
    </AvatarsContext.Provider>
    </OnlineContext.Provider>
  );
}

const root = document.getElementById("root");

if (!root) throw new Error("Missing #root element");

restoreAccent();

createRoot(root).render(<App />);

// Built assets from the cache and the last page offline (public/sw.js). Not in
// dev, where Vite serves modules unhashed and a cache would serve stale code.
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  // Without one (private browsing, say) ky works as it did, from the network.
  navigator.serviceWorker.register("/sw.js").catch(() => {});
}

// Once ky is open, what its pushes left in the tray and on the app icon's badge (public/sw.js) has been read, so
// both go.
const readNotifications = async () => {
  if (document.visibilityState !== "visible") return;
  navigator.clearAppBadge?.().catch(() => {});
  const registration = "serviceWorker" in navigator ? await navigator.serviceWorker.getRegistration() : undefined;

  for (const shown of (await registration?.getNotifications()) ?? []) shown.close();
};

const read = () => void readNotifications().catch(() => {});

read();

document.addEventListener("visibilitychange", read);
