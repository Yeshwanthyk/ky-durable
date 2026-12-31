import { useEffect, useRef } from "react";
import type { BriefItem, BriefView } from "../../protocol";
import { clockWords } from "../time";
import { lengthOf, type Overlap, overlapOf, type Timed, timedItems } from "./day";
import { part } from "./DayBand";

/** The two events that want one time, to scale, with the part they share boxed. */
function ClashPicture({ clash }: { readonly clash: Overlap }) {
  const { first, second } = clash;
  const picture = useRef<HTMLDivElement>(null);
  const [from, to] = [first.from, Math.max(first.to, second.to)];
  const across = (time: number) => `${((time - from) / (to - from)) * 100}%`;
  const place = (each: Pick<Timed, "from" | "to">) => ({ left: across(each.from), width: `${((each.to - each.from) / (to - from)) * 100}%` });

  useEffect(() => {
    const [above, below] = [...(picture.current?.querySelectorAll<HTMLElement>(".clash-bar") ?? [])];
    const timer = setTimeout(() => part(above ?? null, below ?? null), 260);

    return () => clearTimeout(timer);
  }, []);

  return (
    <div ref={picture} className="clash" role="img" aria-label={`${first.title} and ${second.title} overlap for ${lengthOf(clash.to - clash.from)}, from ${clockWords(clash.from)}`}>
      <div className="clash-stage">
        <div className="clash-zone" style={place(clash)} />
        {[first, second].map((each) => (
          <div key={each.id} className="clash-bar" style={place(each)}>
            {each.title}
          </div>
        ))}
      </div>
      <p>
        <span>{clockWords(from)}</span>
        <b>{lengthOf(clash.to - clash.from)} shared</b>
        <span>{clockWords(to)}</span>
      </p>
    </div>
  );
}

/** What they wrote, and what ky would answer. */
function LetterPicture({ letter, reply }: { readonly letter: BriefItem; readonly reply: string }) {
  return (
    <div className="letter">
      <p className="letter-from">
        <b>{letter.title}</b> {letter.meta}
      </p>
      <blockquote>{letter.body}</blockquote>
      {reply === "" ? null : (
        <>
          <p className="letter-from" data-side="ours">
            ky&apos;s draft
          </p>
          <blockquote data-side="ours">{reply}</blockquote>
        </>
      )}
    </div>
  );
}

/** The lead story's picture, drawn from its own data; nothing when that has none to draw. */
export function StoryPicture({ brief }: { readonly brief: BriefView }) {
  const clash = overlapOf(timedItems(brief.items));
  const letter = brief.kind === "draft" ? brief.items.find(({ body }) => (body ?? "") !== "") : undefined;

  if (clash !== null) return <ClashPicture clash={clash} />;

  return letter === undefined ? null : <LetterPicture letter={letter} reply={brief.body} />;
}
