import type { JsonObject, JsonValue } from "@earendil-works/pi-ai";
import { Guard } from "typebox/guard";
import { framesOf, type MediaClip, readMedia } from "../files/media";
import type { PiMessage, PiMessagePart } from "../core/transcript";
import { imageSrc } from "./pick-images";
import type { PiRunningTool } from "../view";
import type { Item, ReportFrom, Tool, Turn } from "./conversation";

/** Reports from subagents, machines, specialists, discussions, automations, check-ins, peers and the chat that opened this one arrive as user messages that start like this. */
const REPORT = /^\[(subagent|machine|specialist|discussion|automation|check-in|peer|chat) ("[^"]*"|[^\],\s]+(?:, @[^\],\s]+)*)[^\]]*\]\s*/;

/** Why a report's work failed, when the report is that and nothing more. The error may have brackets of its own. */
const REASON = /^\[[^\]"]*(?:"[^"]*")?[^\]"]*? (?:failed|did not run): (.*)\]\s*$/s;

/** What a report says, less its `header`. */
const saidIn = (raw: string, header: string) => REASON.exec(raw)?.[1] ?? raw.slice(header.length);

/** The title of the routine whose run a report says failed, in ky or as a machine's task, or never started; undefined for any other report. */
const failedRun = (header: string) => (/^\[automation "([^"]*)" (?:failed|did not run): /.exec(header) ?? /^\[machine [^,]*, task a-[\w-]+ "([^"]*)" failed,/.exec(header))?.[1];

/** A report's quiet line, from its opening bracket: what sent it, and whether it failed or paused. */
function reportFrom(header: string, kind: string, who: string): ReportFrom {
  const routine = failedRun(header);

  if (routine !== undefined) return { verb: "Routine failed", icon: "clock", name: routine, routineFailed: true };
  const name = who.replace(/^"(.*)"$/, "$1");
  const failed = / failed[:\]]/.test(header);

  switch (kind) {
    case "automation":
      return { verb: / paused\]/.test(header) ? "Paused routine" : "Ran routine", icon: "clock", name };
    case "check-in":
      return { verb: failed ? "Check-in failed" : "Checked in", icon: "clock", name };
    case "peer":
      return { verb: "Message from", icon: "chat", name };
    case "chat":
      return { verb: "From", icon: "chat", name };
    default:
      return { verb: failed ? "Failed" : "Report from", icon: "nodes", name: `${kind} ${name}`, handoff: kind === "subagent" };
  }
}

/** A tool argument shows as text only when it is a string. */
const text = (value: JsonValue | undefined) => (Guard.IsString(value) ? value : "");

const short = (value: string, max = 80) =>
  value.length > max ? `${value.slice(0, max - 1)}…` : value;

const firstLine = (value: string) => value.trim().split("\n")[0] ?? "";

/** Scotty's category and imperative summary for one of ky's tools. */
function describe(name: string, args: JsonObject): Pick<Tool, "category" | "summary" | "input"> {
  const path = text(args.path) || text(args.file_path) || text(args.dir);

  switch (name) {
    case "read":
      return { category: "inspect", summary: `Read ${path}`, input: "" };
    case "ls":
      return { category: "inspect", summary: `List ${path || "/workspace"}`, input: "" };
    case "find":
    case "grep":
      return {
        category: "inspect",
        summary: `Search ${short(text(args.pattern) || text(args.query) || path)}`,
        input: ""
      };
    case "write":
      return { category: "change", summary: `Write ${path}`, input: "" };
    case "edit":
      return { category: "change", summary: `Edit ${path}`, input: "" };
    case "delete":
      return { category: "change", summary: `Delete ${path}`, input: "" };
    case "exec": {
      const source = text(args.code) || text(args.command) || text(args.source);

      return { category: "run", summary: short(firstLine(source)) || "exec", input: source };
    }

    case "executor_skills":
      return {
        category: "research",
        summary: `Read ${text(args.app) || text(args.name) || "skills"}`,
        input: JSON.stringify(args, null, 2)
      };
    case "executor_execute":
    case "executor_resume":
      return {
        category: "research",
        summary: `Executor · ${short(firstLine(text(args.description) || text(args.code)) || name)}`,
        input: text(args.code) || JSON.stringify(args, null, 2)
      };
    case "subagent":
    case "machine": {
      const who = text(args.name) || text(args.machine) || text(args.task);

      const verb =
        args.action === "spawn" || args.action === "run"
          ? "Start"
          : args.action === "send"
            ? "Message"
            : args.action === "stop"
              ? "Stop"
              : "List";

      const title = text(args.title);
      const target = [who, title].filter(Boolean).join(" · ") || name;

      return {
        category: "agent",
        summary: verb === "Stop" ? `Stopped ${target}` : `${verb} ${target}`,
        input: text(args.message) || text(args.prompt)
      };
    }

    case "skill_view":
      return { category: "research", summary: `Read skill ${text(args.name)}`, input: JSON.stringify(args, null, 2) };
    case "soul_edit": {
      const action = text(args.action);

      return action === "view" || action === "history"
        ? { category: "research", summary: "Read SOUL.md", input: "" }
        : {
            category: "change",
            summary: `${action.replace(/^./, (c) => c.toUpperCase())} SOUL.md`,
            input: text(args.body) || text(args.new) || JSON.stringify(args, null, 2)
          };
    }

    case "skill_manage":
      return {
        category: "change",
        summary: `${text(args.action).replace(/^./, (c) => c.toUpperCase())} skill ${text(args.name)}`,
        input: text(args.body) || text(args.new) || JSON.stringify(args, null, 2)
      };

    default:
      if (name.startsWith("memory_")) {
        return {
          category: "other",
          summary: `${name.slice(7).replace(/^./, (c) => c.toUpperCase())} memory`,
          input: text(args.text) || text(args.query) || JSON.stringify(args, null, 2)
        };
      }

      return { category: "other", summary: name, input: JSON.stringify(args, null, 2) };
  }
}

/**
 * A string per part, kept, so building the turns again yields the very same
 * strings: comparing those is instant, where a fresh copy of a long output or
 * an image's base64 would be compared character by character.
 */
function keptPer<Part extends object>(make: (part: Part) => string): (part: Part) => string {
  const kept = new WeakMap<Part, string>();

  return (part) => {
    const known = kept.get(part);

    if (known !== undefined) return known;
    const made = make(part);
    kept.set(part, made);

    return made;
  };
}

const resultText = keptPer((part: Extract<PiMessagePart, { type: "tool-result" }>) =>
  part.content.flatMap((content) => (content.type === "text" ? [content.text] : [])).join("\n")
);

const keptImageSrc = keptPer(imageSrc);

/** A value a turn or one of its items holds. */
type Field = string | number | boolean | null | readonly string[];

const sameField = (a: Field, b: Field) =>
  a === b || (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((each, index) => each === b[index]));

/** Whether two records of fields hold the same values under the same keys. */
function sameFields<Value extends { readonly [Key in keyof Value]: Field }>(a: Value, b: Value): boolean {
  // SAFETY: Object.keys lists the record's own keys, each a key of Value.
  const keys = Object.keys(a) as (keyof Value)[];

  return keys.length === Object.keys(b).length && keys.every((key) => sameField(a[key], b[key]));
}

const sameFrom = (a: ReportFrom | null, b: ReportFrom | null) => a === b || (a !== null && b !== null && sameFields(a, b));

const sameClips = (a: readonly MediaClip[], b: readonly MediaClip[]) =>
  a.length === b.length &&
  a.every((clip, index) => {
    const other = b[index];

    return other !== undefined && sameFields(clip, other);
  });

function sameTurn({ items, from, clips, ...turn }: Turn, { items: otherItems, from: otherFrom, clips: otherClips, ...other }: Turn): boolean {
  return sameFields(turn, other) && sameFrom(from, otherFrom) && sameClips(clips, otherClips) && items.length === otherItems.length && items.every((item, index) => sameFields<Item>(item, otherItems[index]!));
}

/** The turns the last build returned, by id. */
let previous = new Map<string, Turn>();

/**
 * Each turn as the last build returned it when nothing in it changed, so a
 * memoised turn view skips it: while a reply streams, only the last turn is new.
 */
function keepUnchanged(turns: Turn[]): Turn[] {
  const kept = turns.map((turn) => {
    const before = previous.get(turn.id);

    return before !== undefined && sameTurn(before, turn) ? before : turn;
  });

  previous = new Map(kept.map((turn) => [turn.id, turn]));

  return kept;
}

function userText(message: PiMessage): string {
  return message.parts.map((part) => (part.type === "text" ? part.text : "")).join("");
}

/** What the user wrote in this chat, oldest first: their own words, without reports or image-only messages. */
export function sentTexts(messages: readonly PiMessage[]): string[] {
  return messages.flatMap((message) => {
    // A message's clips stay with it: ↑ brings back only the words.
    const text = message.role === "user" ? readMedia(userText(message)).text : "";

    return text.trim() === "" || REPORT.test(text) ? [] : [text];
  });
}

const iso = (time: number) => (time > 0 ? new Date(time).toISOString() : null);

/**
 * Folds ky's projected transcript into scotty's turns. A turn starts at
 * each user message and holds the assistant's text, thinking and tool calls
 * that follow, with each call's result folded into its row.
 */
/** What a turn opened under a compaction or reset carries of it. */
function under(boundary: PiMessage | undefined): Pick<Turn, "divider" | "summary"> {
  if (boundary?.boundary === undefined) return {};

  return boundary.boundary === "summary" ? { divider: "summary", summary: userText(boundary) } : { divider: boundary.boundary };
}

export function buildTurns(
  messages: readonly PiMessage[],
  live: PiMessage | null,
  running: boolean,
  runningTools: readonly PiRunningTool[]
): Turn[] {
  const turns: Turn[] = [];
  const calls = new Map<string, Tool>();
  const started = new Map<string, number>();
  let current: Turn | undefined;
  /** A compaction or reset the next turn opens under. */
  let boundary: PiMessage | undefined;

  /** A new turn, from the user's `message`; with none, one ky started, named after the message `at` it opens on. */
  const open = (message: PiMessage | null, at: string): Turn => {
    const { clips, text: raw } = readMedia(message ? userText(message) : "");
    const report = REPORT.exec(raw);
    const images = message ? message.parts.flatMap((part) => (part.type === "image" ? [keptImageSrc(part)] : [])) : [];

    const turn: Turn = {
      // Named by a message, not a position, so a page of the chat before it leaves every turn's id as it was.
      id: message?.id ?? `${at}:turn`,
      state: "completed",
      user: report ? saidIn(raw, report[0]) : raw,
      // A video's frames are for the model; its player shows the video.
      images: images.slice(0, images.length - framesOf(clips)),
      clips,
      from: report ? reportFrom(report[0], report[1] ?? "", report[2] ?? "") : null,
      task: report ? (/\btask (m-[\w-]+)/.exec(report[0])?.[1] ?? null) : null,
      to: message?.to ?? [],
      items: [],
      startedAt: message ? iso(message.timestamp) : null,
      endedAt: null,
      ...under(boundary)
    };

    boundary = undefined;
    turns.push(turn);

    return turn;
  };

  const addAssistant = (message: PiMessage, streaming: boolean) => {
    const turn = current ?? (current = open(null, message.id));
    turn.startedAt ??= iso(message.timestamp);

    message.parts.forEach((part, index) => {
      const id = `${message.id}:${index}`;

      switch (part.type) {
        case "text":
          // Text before a tool call is commentary; the answer is text the turn ends on.
          if (part.text.trim()) {
            turn.items.push({
              kind: "text",
              id,
              text: part.text,
              final: !streaming && message.stopReason !== "toolUse"
            });
          }

          break;
        case "thinking":
          if (part.text.trim()) turn.items.push({ kind: "thinking", id, text: part.text });
          break;
        case "tool-call": {
          // The part arrives over the wire, so a missing arguments object still renders.
          const args: JsonObject = part.arguments ?? {};

          const tool: Tool = {
            kind: "tool",
            id: part.id,
            name: part.name,
            ...describe(part.name, args),
            // A post's call (a run's card) ran before it was posted: it has no result to wait for.
            status: message.posted ? "done" : "running",
            output: "",
            images: [],
            durationMs: null
          };

          calls.set(part.id, tool);
          started.set(part.id, message.timestamp);
          turn.items.push(tool);
          break;
        }

        default:
          break;
      }
    });

    if (message.error) {
      turn.items.push({ kind: "notice", id: `${message.id}:error`, text: message.error, tone: "error" });
    }

    if (message.stopReason === "aborted") turn.state = "aborted";
    else if (message.stopReason === "error") turn.state = "failed";
    turn.endedAt = iso(message.timestamp);
  };

  for (const message of messages) {
    switch (message.role) {
      case "user":
        current = open(message, message.id);
        break;
      case "assistant":
        // A post starts no turn, so it is one of its own, and what a run going on writes after it opens another.
        if (message.posted) {
          current = open(null, message.id);
          current.id = message.id;

          if (message.post !== undefined) current.post = message.post;
        }

        addAssistant(message, false);

        if (message.posted) current = undefined;
        break;
      case "tool":
        for (const part of message.parts) {
          if (part.type !== "tool-result") continue;
          const tool = calls.get(part.id);

          if (!tool) continue;
          tool.status = part.error ? "failed" : "done";
          tool.output = resultText(part);
          tool.images = part.content.flatMap((content) => (content.type === "image" ? [keptImageSrc(content)] : []));
          const at = started.get(part.id);
          tool.durationMs = at && message.timestamp ? message.timestamp - at : null;
        }

        if (current) current.endedAt = iso(message.timestamp);
        break;
      case "specialist":
        (current ?? (current = open(null, message.id))).items.push({
          kind: "specialist",
          id: message.id,
          from: message.from ?? "specialist",
          text: userText(message),
          failed: message.error !== undefined
        });
        break;
      case "notice": {
        // The model's context starts again here: what follows is a new turn, under a divider.
        if (message.boundary !== undefined) {
          // Two in a row: the first gets a turn of its own.
          if (boundary !== undefined) open(null, boundary.id);
          boundary = message;
          current = undefined;
          break;
        }

        const note = userText(message);

        if (note) (current ?? (current = open(null, message.id))).items.push({ kind: "notice", id: message.id, text: note, tone: "info" });
        break;
      }
    }
  }

  // A compaction with nothing after it yet still shows, as a turn of its own.
  if (boundary !== undefined && live === null) open(null, boundary.id);

  if (live) addAssistant(live, true);

  // Calls that never got a result were cut off, unless they are running now.
  const active = new Set(runningTools.map((tool) => tool.callId));

  for (const tool of calls.values()) {
    if (tool.status !== "running") continue;

    if (running && active.has(tool.id)) {
      tool.output = runningTools.find((slot) => slot.callId === tool.id)?.output ?? "";
    } else if (!running) tool.status = "failed";
  }

  const last = turns.at(-1);

  if (last && running) {
    last.state = "streaming";
    last.endedAt = null;
  }

  return keepUnchanged(turns);
}
