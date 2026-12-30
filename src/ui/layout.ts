import { useSyncExternalStore } from "react";

/** The sidebar and panel sit beside the chat from this width; below it they slide over it. */
const WIDE = "(min-width: 1024px)";

export const wide = () => window.matchMedia(WIDE).matches;

function onLayout(listener: () => void): () => void {
  const query = window.matchMedia(WIDE);

  query.addEventListener("change", listener);

  return () => query.removeEventListener("change", listener);
}

/** {@link wide}, kept current as the window is resized or the phone turned. */
export const useWide = () => useSyncExternalStore(onLayout, wide);
