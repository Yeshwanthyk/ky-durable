import { type ReactNode, useRef, useState } from "react";
import type { AutomationInfo, ChatRow } from "../protocol";
import { ago, byDay, useZone } from "./time";
import { Icon } from "../chat-kit/Icon";
import { failing, running } from "./automation-order";
import { type ChatMark, MARK_WORDS } from "./chat-marks";
import { useChanges } from "./use-changes";

const ARCHIVE = { label: "Archive", icon: "archive" } as const;

const UNARCHIVE = { label: "Unarchive", icon: "unarchive" } as const;

/** Marks the open chat or page for the sidebar's fill. */
const page = (current: boolean) => (current ? "page" : undefined);

/** A chat with news reads bold; this says so to a screen reader. */
const unreadNote = (unread: boolean) => (unread ? "New" : undefined);

/** How new a side chat must be to slide into the list rather than just be there. */
const FRESH_MS = 10_000;

// Whether a chat just gained news on screen, so the row glows once.
// One that loads already unread just reads bold; `ready` is false until its time has arrived.
function useNews(unread: boolean, ready = true) {
  return useChanges(unread, ready) > 0 && unread;
}

// A side chat's name, being typed in place of its title. Enter or leaving it saves; Escape keeps the old one.
function RenameField({ title, onDone }: { title: string; onDone: (title: string | null) => void }) {
  const [value, setValue] = useState(title);
  // Enter ends it, then the field's removal blurs it; only the first counts.
  const ended = useRef(false);

  const done = (save: boolean) => {
    if (ended.current) return;

    ended.current = true;
    onDone(save && value.trim() !== "" && value.trim() !== title ? value : null);
  };

  return (
    <input
      className="chat-item chat-rename-field"
      aria-label="Chat name"
      value={value}
      maxLength={200}
      autoFocus
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => setValue(event.target.value)}
      onBlur={() => done(true)}
      onKeyDown={(event) => {
        if (event.key === "Enter") done(true);
        else if (event.key === "Escape") {
          // Escape here only cancels the rename, not whatever slides over the chat.
          event.stopPropagation();
          done(false);
        }
      }}
    />
  );
}

// One side chat in the list, with the buttons that rename it and archive it or put it back.
function SideChat({
  chat,
  mark,
  current,
  unread,
  now,
  onOpen,
  onArchive,
  onRename,
}: {
  chat: ChatRow;
  mark: ChatMark | null;
  current: boolean;
  unread: boolean;
  now: number;
  onOpen: (session: string) => void;
  onArchive: (session: string, archived: boolean) => void;
  onRename: (session: string, title: string) => void;
}) {
  const archived = chat.archived_at !== null;
  const action = archived ? UNARCHIVE : ARCHIVE;
  const news = useNews(unread);
  // A chat started moments ago opens its own space in the list; one there on load just shows.
  const [fresh] = useState(() => Date.now() - chat.created_at < FRESH_MS);
  const [editing, setEditing] = useState(false);
  // The name just given, shown until the list brings it back from the server.
  const [named, setNamed] = useState<string | null>(null);
  const [heard, setHeard] = useState(chat.title);

  if (heard !== chat.title) {
    setHeard(chat.title);
    setNamed(null);
  }

  const title = named ?? (chat.title || "New chat");

  if (editing) {
    return (
      <li className="chat-row">
        <RenameField
          title={chat.title}
          onDone={(next) => {
            setEditing(false);

            if (next === null) return;

            setNamed(next.trim());
            onRename(chat.session, next);
          }}
        />
      </li>
    );
  }

  return (
    <li className="chat-row" data-fresh={fresh}>
      <button
        type="button"
        className="chat-item pressable pressable-row"
        aria-current={page(current)}
        data-unread={unread}
        data-news={news}
        aria-description={unreadNote(unread)}
        onClick={() => onOpen(chat.session)}
        onDoubleClick={() => setEditing(true)}
      >
        <span className="chat-title" data-untitled={named === null && chat.title === ""}>
          {title}
        </span>
        <ChatTime time={chat.updated_at} now={now} />
        <Mark mark={mark} />
      </button>
      <span className="chat-actions">
        <button
          type="button"
          className="icon-button pressable chat-rename"
          aria-label={`Rename ${title}`}
          title="Rename"
          onClick={() => setEditing(true)}
        >
          <Icon name="pencil" size={14} />
        </button>
        <button
          type="button"
          className="icon-button pressable chat-archive"
          aria-label={`${action.label} ${title}`}
          title={action.label}
          onClick={() => onArchive(chat.session, !archived)}
        >
          <Icon name={action.icon} size={14} />
        </button>
      </span>
    </li>
  );
}

// When the chat last moved. News the user has not opened shows in the title's weight, not here.
function ChatTime({ time, now }: { time: number; now: number }) {
  return time > 0 ? <span className="chat-time tabular">{ago(time, now)}</span> : null;
}

// What the chat is doing, drawn before its title and named after it. An idle chat keeps the space, so titles line up.
function Mark({ mark }: { mark: ChatMark | null }) {
  return mark === null ? <span className="chat-mark" /> : <span className="chat-mark" data-mark={mark} role="img" aria-label={MARK_WORDS[mark]} />;
}

// The archived side chats, folded away under their count.
function ArchivedChats({ chats, row }: { chats: readonly ChatRow[]; row: (chat: ChatRow) => ReactNode }) {
  const [open, setOpen] = useState(false);

  if (chats.length === 0) return null;

  return (
    <>
      <button
        type="button"
        className="sidebar-head sidebar-toggle pressable pressable-row"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span>
          Archived <span className="tabular">{chats.length}</span>
        </span>
        <Icon name={open ? "chevronDown" : "chevronRight"} size={14} />
      </button>
      {open ? (
        <ul className="chat-list" data-scroll>
          {chats.map(row)}
        </ul>
      ) : null}
    </>
  );
}

// The Desk, above the main chat, with how many things wait on the user across every chat.
function DeskEntry({ current, waiting, onOpen }: { current: boolean; waiting: number; onOpen: () => void }) {
  return (
    <ul className="chat-list chat-list-pinned">
      <li>
        <button type="button" className="chat-item desk-entry pressable pressable-row" aria-current={page(current)} onClick={onOpen}>
          <Icon name="layers" size={15} />
          <span className="chat-title">Desk</span>
          {waiting > 0 ? (
            <span className="desk-badge tabular" aria-label={`${waiting} waiting`}>
              {waiting}
            </span>
          ) : null}
        </button>
      </li>
    </ul>
  );
}

// The main chat, alone at the top, open unless a side chat or a page is.
function MainChat({ mark, current, unread, updatedAt, now, onOpen }: { mark: ChatMark | null; current: boolean; unread: boolean; updatedAt: number; now: number; onOpen: () => void }) {
  const news = useNews(unread, updatedAt > 0);

  return (
    <ul className="chat-list chat-list-pinned">
      <li>
        <button
          type="button"
          className="chat-item pressable pressable-row"
          aria-current={page(current)}
          data-unread={unread}
          data-news={news}
          aria-description={unreadNote(unread)}
          onClick={onOpen}
        >
          <span className="chat-title">Main chat</span>
          <ChatTime time={updatedAt} now={now} />
          <Mark mark={mark} />
        </button>
      </li>
    </ul>
  );
}

// The side chats still open, newest first under a quiet heading for each day.
function SideChats({ chats, now, row }: { chats: readonly ChatRow[]; now: number; row: (chat: ChatRow) => ReactNode }) {
  if (chats.length === 0) return <p className="sidebar-empty">Start one for a tangent. It remembers what the main chat does.</p>;

  return (
    <ul className="chat-list" aria-label="Side chats" data-scroll>
      {byDay(chats, (chat) => chat.updated_at, now).map(([label, group]) => (
        <li key={label} className="chat-day">
          <h3 className="chat-day-head">{label}</h3>
          <ul className="chat-day-list">{group.map(row)}</ul>
        </li>
      ))}
    </ul>
  );
}

// What ky made, apart from the chats at the sidebar's foot, so the list starts with the main chat:
// Skills, Artifacts and Routines, with a live dot while a routine runs, red while one's last run failed.
function SidebarFoot({
  skills,
  onSkills,
  artifacts,
  onArtifacts,
  automations,
  routine,
  onRoutine,
}: {
  skills: boolean;
  onSkills: () => void;
  artifacts: boolean;
  onArtifacts: () => void;
  automations: readonly AutomationInfo[];
  routine: boolean;
  onRoutine: () => void;
}) {
  return (
    <div className="sidebar-foot">
      <button type="button" className="sidebar-foot-button pressable" aria-label="Skills" title="Skills" aria-current={page(skills)} onClick={onSkills}>
        <Icon name="list" size={16} />
      </button>
      <button type="button" className="sidebar-foot-button pressable" aria-label="Artifacts" title="Artifacts" aria-current={page(artifacts)} onClick={onArtifacts}>
        <Icon name="grid" size={16} />
      </button>
      <button type="button" className="sidebar-foot-button pressable" aria-label="Routines" title="Routines" aria-current={page(routine)} onClick={onRoutine}>
        <Icon name="clock" size={16} />
        {automations.some(failing) ? (
          <span className="sidebar-live" data-tone="failed" role="status" aria-label="A routine failed" />
        ) : automations.some(running) ? (
          <span className="sidebar-live" role="status" aria-label="A routine is running" />
        ) : null}
      </button>
    </div>
  );
}

// The chats you talk to ky in: the main one, then side chats. They share one memory.
export function Sidebar({
  chats,
  session,
  main,
  mainUpdatedAt,
  mark,
  unread,
  now,
  onOpen,
  onNew,
  onSearch,
  onArchive,
  onRename,
  creating,
  artifacts,
  onArtifacts,
  skills,
  onSkills,
  automations,
  routine,
  onRoutine,
  desk,
  onDesk,
  waiting,
}: {
  chats: readonly ChatRow[];
  session: string;
  main: string;
  /** When ky last answered in the main chat; 0 if never. */
  mainUpdatedAt: number;
  /** What a chat is doing, for the mark before its title; null while it is idle. */
  mark: (session: string) => ChatMark | null;
  /** Whether a chat has news the user has not opened. */
  unread: (session: string) => boolean;
  now: number;
  onOpen: (session: string) => void;
  onNew: () => void;
  onSearch: () => void;
  onArchive: (session: string, archived: boolean) => void;
  onRename: (session: string, title: string) => void;
  creating: boolean;
  /** Whether the Artifacts page is open, over the chat. */
  artifacts: boolean;
  onArtifacts: () => void;
  /** Whether the Skills page is open, over the chat. */
  skills: boolean;
  onSkills: () => void;
  /** The routines, for the footer's live dot while one runs. */
  automations: readonly AutomationInfo[];
  /** Whether the Routines page is open, over the chat. */
  routine: boolean;
  onRoutine: () => void;
  /** Whether the Desk page is open, over the chat. */
  desk: boolean;
  onDesk: () => void;
  /** The approvals, cards and briefs still waiting on the user, for the Desk's badge. */
  waiting: number;
}) {
  useZone();
  const active = chats.filter((chat) => chat.archived_at === null);
  const archived = chats.filter((chat) => chat.archived_at !== null);

  const row = (chat: ChatRow) => (
    <SideChat
      key={chat.session}
      chat={chat}
      mark={mark(chat.session)}
      current={session === chat.session && !desk}
      unread={unread(chat.session)}
      now={now}
      onOpen={onOpen}
      onArchive={onArchive}
      onRename={onRename}
    />
  );

  return (
    <nav className="sidebar" aria-label="Chats">
      <button type="button" className="sidebar-search pressable pressable-row" onClick={onSearch}>
        <Icon name="search" size={14} />
        <span>Search</span>
        <kbd className="palette-kbd">⌘K</kbd>
      </button>
      <button type="button" className="sidebar-new pressable" aria-label="New side chat" disabled={creating} onClick={onNew}>
        <Icon name="compose" size={15} />
        New chat
      </button>
      <DeskEntry current={desk} waiting={waiting} onOpen={onDesk} />
      <MainChat
        mark={mark(main)}
        current={session === main && !artifacts && !skills && !routine && !desk}
        unread={unread(main)}
        updatedAt={mainUpdatedAt}
        now={now}
        onOpen={() => onOpen(main)}
      />
      {/* A rule, not a label, sets the side chats apart; each day of them gets a quiet heading. */}
      <hr className="sidebar-rule" />
      <SideChats chats={active} now={now} row={row} />
      <ArchivedChats chats={archived} row={row} />
      {/* On a phone, where the drawer is the whole screen, a new chat is one round button over the foot. */}
      <button type="button" className="sidebar-fab pressable" aria-label="New chat" title="New chat" disabled={creating} onClick={onNew}>
        <Icon name="compose" size={20} />
      </button>
      <SidebarFoot skills={skills} onSkills={onSkills} artifacts={artifacts} onArtifacts={onArtifacts} automations={automations} routine={routine} onRoutine={onRoutine} />
    </nav>
  );
}
