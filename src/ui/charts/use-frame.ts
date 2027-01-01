import { type RefObject, useLayoutEffect, useState } from "react";
import type { Frame } from "./plot";

/** The charts' text size as drawn (chat-content.css), which the reader's own size scales. */
const TEXT = 11.5;

/** How wide an element is and how large its text, kept current; a guess until it is laid out. */
export function useFrame(ref: RefObject<HTMLElement | null>): Frame {
  const [frame, setFrame] = useState<Frame>({ width: 640, scale: 1 });

  useLayoutEffect(() => {
    const element = ref.current;

    if (element === null) return;

    const measure = () => {
      const width = element.clientWidth;
      const scale = Number.parseFloat(getComputedStyle(element).fontSize) / TEXT || 1;

      // A hidden chart has no width; it keeps the last until it shows.
      if (width > 0) setFrame((before) => (before.width === width && before.scale === scale ? before : { width, scale }));
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);

    // A larger text size makes the lines around it taller, not the chart wider.
    if (element.parentElement !== null) observer.observe(element.parentElement);

    return () => observer.disconnect();
  }, [ref]);

  return frame;
}
