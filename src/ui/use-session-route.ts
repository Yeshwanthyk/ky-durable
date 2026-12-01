import { useEffect, useState } from "react";
import Type from "typebox";
import { decodeOr } from "../core/decode";
import { MAIN_SESSION } from "./open-chat";

/** A notification destination, as public/sw.js posts it to an open ky. */
const OpenChat = Type.Object({ type: Type.Literal("open-chat"), search: Type.String() });

/** What the Artifacts page shows: everything, or one kind. */
const ARTIFACT_KINDS = ["all", "sites", "images", "videos", "audio"] as const;

export type ArtifactKind = (typeof ARTIFACT_KINDS)[number];

/** What the Skills page shows: everything, kits, plain skills, the ones with questions to answer, or the archive. */
const SKILL_FILTERS = ["all", "kits", "skills", "needs", "archived"] as const;

export type SkillFilter = (typeof SKILL_FILTERS)[number];

function sessionFromUrl(search = location.search): string {
  const session = new URLSearchParams(search).get("session");

  return session && /^[\w-]{1,64}$/.test(session) ? session : MAIN_SESSION;
}

function artifactsFromUrl(search = location.search): ArtifactKind | null {
  const kind = new URLSearchParams(search).get("artifacts");

  return ARTIFACT_KINDS.find((each) => each === kind) ?? null;
}

function skillsFromUrl(search = location.search): SkillFilter | null {
  const filter = new URLSearchParams(search).get("skills");

  return SKILL_FILTERS.find((each) => each === filter) ?? null;
}

/** The Routines page: "" for the list, else the routine open in it, by its id. */
function routineFromUrl(search = location.search): string | null {
  const id = new URLSearchParams(search).get("routines");

  return id !== null && /^[\w-]{0,64}$/.test(id) ? id : null;
}

/** Empty for Desk as a whole, or the ID of the brief to show. */
const deskFromUrl = (search = location.search) => new URLSearchParams(search).get("desk");

declare global {
  interface Window {
    /** The installed app's launches (Chromium): the manifest's launch_handler brings an open ky forward instead of opening another. */
    readonly launchQueue?: { setConsumer(consume: (params: { readonly targetURL?: string }) => void): void };
  }
}

const urlOf = (session: string, artifacts: ArtifactKind | null = null, skills: SkillFilter | null = null, routine: string | null = null, desk: string | null = null) => {
  const query = new URLSearchParams();

  if (desk !== null) query.set("desk", desk);

  if (artifacts !== null) query.set("artifacts", artifacts);

  if (skills !== null) query.set("skills", skills);

  if (routine !== null) query.set("routines", routine);

  if (session !== MAIN_SESSION) query.set("session", session);
  const search = query.toString().replace(/^desk=(&|$)/, "desk$1");

  return search === "" ? "/" : `/?${search}`;
};

/** The open chat, and the Artifacts, Skills or a routine's page when one covers the chat. */
export type Route = {
  readonly session: string;
  readonly artifacts: ArtifactKind | null;
  readonly skills: SkillFilter | null;
  /** The routine whose page is open, by id. */
  readonly routine: string | null;
  /** Each visit shows Today from its start or at the brief named in the address. */
  readonly desk: { readonly brief: string; readonly visit: number } | null;
  /** Opens a chat, closing either page. */
  readonly go: (next: string) => void;
  readonly showArtifacts: (kind: ArtifactKind) => void;
  readonly showSkills: (filter: SkillFilter) => void;
  readonly showRoutine: (id: string) => void;
  readonly showDesk: () => void;
};

// The open chat and the page over it live in the URL, so back and forward move between them.
export function useSessionRoute(): Route {
  const [session, setSession] = useState(sessionFromUrl);
  const [artifacts, setArtifacts] = useState(artifactsFromUrl);
  // One page at a time: the Artifacts page wins a URL that names both.
  const [skills, setSkills] = useState(() => (artifactsFromUrl() === null ? skillsFromUrl() : null));
  const [routine, setRoutine] = useState(() => (artifactsFromUrl() === null && skillsFromUrl() === null ? routineFromUrl() : null));

  const [desk, setDesk] = useState<Route["desk"]>(() => {
    const brief = artifactsFromUrl() === null && skillsFromUrl() === null && routineFromUrl() === null ? deskFromUrl() : null;

    return brief === null ? null : { brief, visit: 0 };
  });

  useEffect(() => {
    const show = (search: string, push: boolean) => {
      const next = sessionFromUrl(search);
      const kind = artifactsFromUrl(search);
      const filter = kind === null ? skillsFromUrl(search) : null;
      const shown = kind === null && filter === null ? routineFromUrl(search) : null;
      const brief = kind === null && filter === null && shown === null ? deskFromUrl(search) : null;
      const url = urlOf(next, kind, filter, shown, brief);

      if (push) {
        if (url !== location.pathname + location.search) history.pushState(null, "", url);
        else if (!brief) return;
      }

      setSession(next);
      setArtifacts(kind);
      setSkills(filter);
      setRoutine(shown);
      setDesk((open) => (brief === null ? null : { brief, visit: (open?.visit ?? 0) + 1 }));
    };

    const onPop = () => show(location.search, false);

    // A tapped notification opens its chat or Desk here, as going to it would, without reloading the page.
    const onMessage = (event: MessageEvent) => {
      const open = decodeOr(OpenChat, event.data, undefined);

      if (open) show(open.search, true);
    };

    // An installed ky launched again, from a shortcut say, opens where it was launched at here, as a tapped
    // notification's chat does. Its first launch is the address already open.
    window.launchQueue?.setConsumer(({ targetURL }) => {
      const target = targetURL === undefined ? null : new URL(targetURL);

      if (target?.origin === location.origin) show(target.search, true);
    });

    const worker = "serviceWorker" in navigator ? navigator.serviceWorker : undefined;
    addEventListener("popstate", onPop);
    worker?.addEventListener("message", onMessage);

    return () => {
      removeEventListener("popstate", onPop);
      worker?.removeEventListener("message", onMessage);
    };
  }, []);

  const go = (next: string) => {
    if (next === session && artifacts === null && skills === null && routine === null && !desk) return;
    history.pushState(null, "", urlOf(next));
    setSession(next);
    setArtifacts(null);
    setSkills(null);
    setRoutine(null);
    setDesk(null);
  };

  const showArtifacts = (kind: ArtifactKind) => {
    if (kind === artifacts) return;
    history.pushState(null, "", urlOf(session, kind));
    setArtifacts(kind);
    setSkills(null);
    setRoutine(null);
    setDesk(null);
  };

  const showSkills = (filter: SkillFilter) => {
    if (filter === skills) return;
    history.pushState(null, "", urlOf(session, null, filter));
    setSkills(filter);
    setArtifacts(null);
    setRoutine(null);
    setDesk(null);
  };

  /** The Routines page with `id` open, "" for none: opening the page is a step back can undo, opening a row in it is not. */
  const showRoutine = (id: string) => {
    if (id === routine) return;
    history[routine === null ? "pushState" : "replaceState"](null, "", urlOf(session, null, null, id).replace(/routines=(&|$)/, "routines$1"));
    setRoutine(id);
    setArtifacts(null);
    setSkills(null);
    setDesk(null);
  };

  const showDesk = () => {
    if (desk) return;
    history.pushState(null, "", urlOf(session, null, null, null, ""));
    setDesk({ brief: "", visit: 0 });
    setArtifacts(null);
    setSkills(null);
    setRoutine(null);
  };

  return { session, artifacts, skills, routine, desk, go, showArtifacts, showSkills, showRoutine, showDesk };
}
