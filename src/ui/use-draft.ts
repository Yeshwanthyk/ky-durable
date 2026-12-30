import type { ImageContent } from "@earendil-works/pi-ai";
import type { UserInput } from "@earendil-works/pi-durable";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { framesOf, imagesOf, MAX_CLIPS, MAX_IMAGES, mediaKind, mediaTag, readMedia } from "../files/media";
import { outgoingText, standInFile, type Upload } from "../outbox";
import { clipOf, type PendingClip, prepareClip, recordedClip, uploadClip, UploadOffline } from "./pick-media";
import { prepareImage, type PendingImage } from "./pick-images";
import type { Recording } from "./use-recorder";

export type Draft = {
  /** The chat this draft is for. */
  readonly session: string;
  readonly prompt: string;
  readonly setPrompt: (prompt: string) => void;
  readonly images: readonly PendingImage[];
  /** Voice notes and videos to send, each uploading until it has a file. */
  readonly clips: readonly PendingClip[];
  /** Images and clips still being read, shrunk or uploaded. */
  readonly reading: number;
  readonly imageError: string | null;
  /** Send was pressed on a voice note: the message goes once the note has gone up, whatever page is open by then. */
  readonly sendWhenReady: boolean;
  readonly setSendWhenReady: (send: boolean) => void;
  /** Images, audio and video, each read as its kind. */
  readonly addFiles: (files: File[]) => void;
  readonly addRecording: (recording: Recording) => void;
  readonly removeImage: (id: string) => void;
  readonly removeClip: (id: string) => void;
  readonly setError: (message: string | null) => void;
  /**
   * Empties the composer and hands back what it held, or null if it held nothing. Frames go only to a model that
   * reads images. A clip that couldn't go up offline is named by a stand-in, and goes up with the message.
   */
  readonly take: (seesImages: boolean) => Taken | null;
  /** Puts a message taken back from the queue into the composer, ahead of anything typed since; with its clips not yet up. */
  readonly restore: (input: UserInput, uploads?: readonly Upload[]) => void;
  /** Puts a suggested ask in the composer: alone when it is empty, else ahead of what is there. */
  readonly pick: (text: string) => void;
};

/** What the composer held, to send: the message, and the clips that go up before it. */
export type Taken = { readonly input: UserInput; readonly uploads: readonly Upload[] };

/** The words, then a tag per clip (after the words, so a leading @specialist still leads); images first, then video frames. */
function input(text: string, images: readonly PendingImage[], clips: readonly PendingClip[], seesImages: boolean): UserInput {
  const tags = clips.flatMap((pending) => {
    const clip = clipOf(pending, seesImages);

    return clip ? [mediaTag(clip)] : [];
  });

  const words = [text, ...tags].filter((each) => each !== "").join("\n\n");
  const frames = seesImages ? clips.flatMap((clip) => clip.frames) : [];

  if (images.length === 0 && frames.length === 0) return words;

  return [
    ...images.map(({ type, data, mimeType }) => ({ type, data, mimeType })),
    ...frames.map(({ type, data, mimeType }) => ({ type, data, mimeType })),
    ...(words ? [{ type: "text" as const, text: words }] : [])
  ];
}

type DraftEntry = {
  readonly prompt: string;
  readonly images: readonly PendingImage[];
  readonly clips: readonly PendingClip[];
  readonly reading: number;
  readonly imageError: string | null;
  readonly sendWhenReady: boolean;
};

const EMPTY_DRAFT: DraftEntry = { prompt: "", images: [], clips: [], reading: 0, imageError: null, sendWhenReady: false };

const isEmpty = (entry: DraftEntry) => entry.prompt.trim() === "" && entry.images.length === 0 && entry.clips.length === 0;

// One draft per chat for as long as the page is open: switching chats or opening Desk, Routines, Skills or Artifacts keeps it.
const drafts = new Map<string, DraftEntry>();

// Local clip previews, let go only when their clip leaves its draft (sent or removed), not when the composer unmounts.
const previews = new Set<string>();

const listeners = new Set<() => void>();

const emit = () => {
  for (const listener of listeners) listener();
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
};

const entryOf = (session: string): DraftEntry => drafts.get(session) ?? EMPTY_DRAFT;

function changeEntry(session: string, update: (current: DraftEntry) => DraftEntry) {
  const current = entryOf(session);
  const next = update(current);

  if (next === current) return;
  drafts.set(session, next);
  emit();
}

const forget = (clip: PendingClip) => {
  if (previews.delete(clip.preview)) URL.revokeObjectURL(clip.preview);
};

// Voice notes being recorded: not in a draft until they stop.
const recordings = new Set<symbol>();

/** Keep a deploy from reloading the page while a voice note records; returns what lets it go. */
export function holdForRecording(): () => void {
  const recording = Symbol("recording");
  recordings.add(recording);
  emit();

  return () => {
    recordings.delete(recording);
    emit();
  };
}

const hasDraft = () => {
  if (recordings.size > 0) return true;

  for (const entry of drafts.values()) {
    if (!isEmpty(entry) || entry.reading > 0) return true;
  }

  return false;
};

// What the composer holds for one chat before it is sent: the text, the images and the clips attached to it.
export function useDraft(session: string): Draft {
  const entry = useSyncExternalStore(subscribe, () => entryOf(session), () => EMPTY_DRAFT);

  const actions = useMemo(() => {
    const updateClip = (id: string, change: Partial<PendingClip>) =>
      changeEntry(session, (current) => ({
        ...current,
        clips: current.clips.map((clip) => (clip.id === id ? { ...clip, ...change } : clip))
      }));

    /** Read on the device, then upload. A clip that doesn't upload keeps its bytes and waits to go up with the message. */
    const addClip = (read: Promise<{ clip: PendingClip; body: Blob }>) => {
      changeEntry(session, (current) => ({ ...current, reading: current.reading + 1 }));
      read
        .then(async ({ clip, body }) => {
          previews.add(clip.preview);
          changeEntry(session, (current) => ({ ...current, clips: [...current.clips, clip] }));

          try {
            const file = await uploadClip(body, clip.type, (progress) => updateClip(clip.id, { progress }));
            updateClip(clip.id, { file, progress: 1 });
          } catch (error) {
            const offline = error instanceof UploadOffline;
            updateClip(clip.id, { body, waiting: true, progress: 0, failed: !offline });

            if (!offline) throw error;
          }
        })
        // The readers and the upload reject only with Errors.
        .catch((error: Error) => changeEntry(session, (current) => ({ ...current, imageError: error.message })))
        .finally(() => changeEntry(session, (current) => ({ ...current, reading: Math.max(0, current.reading - 1) })));
    };

    const setPrompt = (prompt: string) =>
      changeEntry(session, (current) => (current.prompt === prompt ? current : { ...current, prompt }));

    const setError = (imageError: string | null) =>
      changeEntry(session, (current) => (current.imageError === imageError ? current : { ...current, imageError }));

    const setSendWhenReady = (sendWhenReady: boolean) =>
      changeEntry(session, (current) => (current.sendWhenReady === sendWhenReady ? current : { ...current, sendWhenReady }));

    const addFiles = (files: File[]) => {
      const { images, clips } = entryOf(session);
      const pictures = files.filter((file) => file.type.startsWith("image/"));
      const sounds = files.filter((file) => mediaKind(file.type) !== null);
      const room = MAX_IMAGES - images.length;
      const clipRoom = MAX_CLIPS - clips.length;

      setError(
        pictures.length > room ? `Attach at most ${MAX_IMAGES} images.` : sounds.length > clipRoom ? `Attach at most ${MAX_CLIPS} clips.` : files.length > pictures.length + sounds.length ? "Attach images, audio or video." : null
      );

      for (const file of pictures.slice(0, Math.max(0, room))) {
        changeEntry(session, (current) => ({ ...current, reading: current.reading + 1 }));
        prepareImage(file)
          .then((image) => changeEntry(session, (current) => ({ ...current, images: [...current.images, image] })))
          // prepareImage rejects only with Errors.
          .catch((error: Error) => setError(error.message))
          .finally(() => changeEntry(session, (current) => ({ ...current, reading: Math.max(0, current.reading - 1) })));
      }

      for (const file of sounds.slice(0, Math.max(0, clipRoom))) addClip(prepareClip(file).then((clip) => ({ clip, body: file })));
    };

    const addRecording = (recording: Recording) => {
      if (entryOf(session).clips.length >= MAX_CLIPS) {
        setError(`Attach at most ${MAX_CLIPS} clips.`);

        return;
      }

      addClip(Promise.resolve({ clip: recordedClip(recording), body: recording.blob }));
    };

    const ahead = (text: string) =>
      changeEntry(session, (current) => ({ ...current, prompt: current.prompt.trim() ? `${text}\n\n${current.prompt}` : text }));

    const removeImage = (id: string) =>
      changeEntry(session, (current) => ({ ...current, images: current.images.filter((image) => image.id !== id), imageError: null }));

    const removeClip = (id: string) => {
      const gone = entryOf(session).clips.find((clip) => clip.id === id);

      if (gone) forget(gone);
      changeEntry(session, (current) => ({ ...current, clips: current.clips.filter((clip) => clip.id !== id), imageError: null }));
    };

    const take = (seesImages: boolean) => {
      const { prompt, images, clips } = entryOf(session);
      const text = prompt.trim();

      if (!text && images.length === 0 && clips.length === 0) return null;
      changeEntry(session, (current) => ({ ...current, prompt: "", images: [], clips: [], imageError: null }));

      // The thread plays a sent clip from its file; the local copy can go. One still waiting keeps its bytes for the upload.
      for (const clip of clips) forget(clip);
      const uploads: Upload[] = [];

      const named = clips.map((clip) => {
        if (clip.file !== null || clip.body === undefined) return clip;
        const file = standInFile();
        uploads.push({ file, body: clip.body, type: clip.type });

        return { ...clip, file };
      });

      return { input: input(text, images, named, seesImages), uploads };
    };

    const restore = (back: UserInput, uploads: readonly Upload[] = []) => {
      const { clips: named, text } = readMedia(outgoingText(back));
      const all = imagesOf(back);
      const frames: ImageContent[] = all.slice(all.length - framesOf(named));
      let next = 0;

      const returned = all.slice(0, all.length - frames.length).map((image, index) => ({ ...image, id: crypto.randomUUID(), name: `Image ${index + 1}` }));

      // A clip taken back went up already: it keeps its file and its frames. One that waited offline keeps its bytes.
      const clipsBack = named.map((clip): PendingClip => {
        const own = frames.slice(next, next + clip.frames);
        next += clip.frames;
        const waiting = uploads.find((each) => each.file === clip.file);

        if (waiting === undefined) return { ...clip, id: crypto.randomUUID(), frames: own, preview: `/files/${clip.file}`, file: clip.file, progress: 1 };
        const preview = URL.createObjectURL(waiting.body);
        previews.add(preview);

        return { ...clip, id: crypto.randomUUID(), frames: own, preview, file: null, progress: 0, body: waiting.body, waiting: true };
      });

      changeEntry(session, (current) => ({
        ...current,
        prompt: current.prompt.trim() ? `${text}\n\n${current.prompt}` : text,
        images: [...returned, ...current.images].slice(0, MAX_IMAGES),
        clips: [...clipsBack, ...current.clips].slice(0, MAX_CLIPS)
      }));
    };

    return { setPrompt, setSendWhenReady, addFiles, addRecording, removeImage, removeClip, setError, take, restore, pick: ahead };
  }, [session]);

  return { session, ...entry, ...actions };
}

// A new deploy is live: reload, unless that would throw away a draft.
export function useReloadOnDeploy(updated: boolean) {
  const kept = useSyncExternalStore(subscribe, hasDraft, () => false);

  useEffect(() => {
    if (updated && !kept) location.reload();
  }, [updated, kept]);
}
