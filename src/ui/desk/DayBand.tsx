import { type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "../../chat-kit/Icon";
import type { BriefItem, BriefView } from "../../protocol";
import { sameDay, wallIn } from "../schedule";
import { clockWords, useZone } from "../time";
import { type Band, bandOf, lengthOf, type Overlap, settledClash, type Timed } from "./day";
import { noiseAt, spring } from "./motion";

const HOUR = 3_600_000;

/** Where a time stands in the band, in percent of its width. */
const across = ({ from, to }: Pick<Band, "from" | "to">, time: number) => (Math.min(Math.max(time - from, 0), to - from) / (to - from)) * 100;

const span = (band: Pick<Band, "from" | "to">, each: { readonly from: number; readonly to: number }): CSSProperties => ({
  left: `${across(band, each.from)}%`,
  width: `${across(band, each.to) - across(band, each.from)}%`
});

/** What pulls two things in one slot apart: they start together and spring back, passing their places on the way. */
export function part(first: HTMLElement | null, second: HTMLElement | null): void {
  for (const [element, from] of [[first, 12], [second, -12]] as const) {
    if (element === null) continue;
    spring({
      on: element,
      move: "part",
      from: [from, 0, 0],
      to: [0, 0, 0],
      omega: 13,
      zeta: 0.24,
      near: 0.2,
      draw: ([y], settled) => {
        element.style.translate = settled ? "" : `0 ${y.toFixed(1)}px`;
      }
    });
  }
}

const hourOf = (time: number, zone: string, first: boolean) => {
  const { hour } = wallIn(time, zone);
  const word = String(hour % 12 || 12);

  return first || hour === 12 ? `${word} ${hour < 12 ? "AM" : "PM"}` : word;
};

const covers = ({ from, to }: { readonly from: number; readonly to: number }, time: number) => time >= from && time <= to;

/** How busy a moment is: a clash most, free time not at all. */
function loadAt({ timed, clash }: Band, time: number, calm: boolean): number {
  const busy = timed.filter((each) => each.type !== "window" && covers(each, time)).length;

  return Math.min(1.6, (busy + Number(!calm && clash !== null && covers(clash, time))) * 0.55);
}

/** How busy each step across the band is, with its edges smoothed. */
function loads(band: Band, steps: number, calm: boolean): Float32Array {
  const load = new Float32Array(steps);

  for (let index = 0; index < steps; index++) load[index] = loadAt(band, band.from + (index / (steps - 1)) * (band.to - band.from), calm);

  for (let pass = 0; pass < 3; pass++) for (let index = 1; index < steps - 1; index++) load[index] = ((load[index - 1] ?? 0) + (load[index] ?? 0) * 2 + (load[index + 1] ?? 0)) / 4;

  return load;
}

const STEP = 6;

const ROW = 9;

/** The water behind the day: lines that lie flat where it is free, and rise where it is booked. `drift` moves it while it settles. */
function drawWater(canvas: HTMLCanvasElement, band: Band, calm: boolean, drift: number): void {
  const { width, height } = canvas.getBoundingClientRect();
  const pen = canvas.getContext("2d");
  const ratio = Math.min(2, window.devicePixelRatio || 1);

  if (pen === null || width === 0) return;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  pen.scale(ratio, ratio);
  pen.strokeStyle = getComputedStyle(canvas).color;
  pen.globalAlpha = 0.17;
  pen.beginPath();
  const load = loads(band, Math.ceil(width / STEP) + 1, calm);

  for (let row = 0; 10 + row * ROW < height - 26; row++) {
    load.forEach((busy, index) => {
      const x = index * STEP;
      const y = 10 + row * ROW + noiseAt(x * 0.009 + drift * 1.3, row * 0.23, 3) * 4 + busy * noiseAt(x * 0.06 - drift * 4, row * 0.41 + 9, 5) * (calm ? 5 : 11) * (1 + drift * 1.5);

      if (index === 0) pen.moveTo(x, y);
      else pen.lineTo(x, y);
    });
  }

  pen.stroke();
}

function Water({ band, calm }: { readonly band: Band; readonly calm: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawn = useRef(() => {});

  drawn.current = () => {
    if (canvas.current !== null) drawWater(canvas.current, band, calm, 0);
  };

  useLayoutEffect(() => drawn.current());

  // It settles once: when the day is drawn, and again when the clash is dealt with.
  useEffect(() => {
    const water = canvas.current;

    if (water === null) return;
    spring({ on: water, from: [1, 0, 0], to: [0, 0, 0], omega: 3.4, zeta: 1, near: 0.006, draw: ([drift]) => drawWater(water, band, calm, drift) });
    const watch = new ResizeObserver(() => drawn.current());
    watch.observe(water);

    return () => watch.disconnect();
    // The band is a new object with every tick of the clock, and no reason to move again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [calm]);

  return <canvas ref={canvas} className="band-water" aria-hidden="true" />;
}

function Block({ band, each, clashing, chosen, onChoose }: { readonly band: Band; readonly each: Timed; readonly clashing: boolean; readonly chosen: boolean; readonly onChoose: () => void }) {
  return (
    <button
      type="button"
      className="band-block"
      data-type={each.type}
      data-lane={each.lane}
      data-clash={clashing || undefined}
      aria-pressed={chosen}
      aria-label={`${each.title}, ${clockWords(each.from)}`}
      style={span(band, each)}
      onClick={onChoose}
    >
      {each.type === "drive" ? <i /> : <span>{each.title}</span>}
    </button>
  );
}

function ClashZone({ band, clash, settled }: { readonly band: Band; readonly clash: Overlap; readonly settled: BriefView | undefined }) {
  return (
    <>
      <div className="band-clash" data-settled={settled !== undefined || undefined} style={span(band, clash)} />
      <span className="band-clash-tag" data-settled={settled !== undefined || undefined} style={{ left: `${across(band, clash.from)}%` }}>
        {settled === undefined ? `Clash, ${lengthOf(clash.to - clash.from)}` : `Told ky: ${settled.answer}`}
      </span>
    </>
  );
}

/** "in 40 min" while it is near, "now" while it is on. */
function whenOf({ from, to }: Timed, now: number): string {
  if (from <= now) return to > now ? "now" : "";

  return from - now < 2 * HOUR ? `in ${lengthOf(from - now)}` : "";
}

/** The chosen thing in words, as its block may have no room for them. */
function Readout({ each, now, onStep }: { readonly each: Timed; readonly now: number; readonly onStep: (by: 1 | -1) => void }) {
  const long = each.type === "drive" || each.open ? "" : lengthOf(each.to - each.from);
  const about = [each.type === "window" ? "" : long, whenOf(each, now), each.detail].filter((part) => part !== "").join(" · ");

  return (
    <div className="band-readout">
      <p aria-live="polite">
        <b>{each.type === "window" ? `${clockWords(each.from)} to ${clockWords(each.to)}` : clockWords(each.from)}</b> <span>{each.title}</span> <i>{about}</i>
      </p>
      <button type="button" className="icon-button pressable" aria-label="Earlier" onClick={() => onStep(-1)}>
        <Icon name="chevronRight" size={12} className="band-back" />
      </button>
      <button type="button" className="icon-button pressable" aria-label="Later today" onClick={() => onStep(1)}>
        <Icon name="chevronRight" size={12} />
      </button>
    </div>
  );
}

/** The day's blocks spring out from now to their own times, then a clash's two push each other apart. */
function land(strip: HTMLElement, now: number): void {
  const line = (strip.clientWidth * now) / 100;

  strip.querySelectorAll<HTMLElement>(".band-block").forEach((block, index) => {
    if (block.offsetLeft < line) return;
    spring({
      on: block,
      from: [line - block.offsetLeft, 0.05, 0],
      to: [0, 1, 0],
      omega: 9.5 - Math.min(index, 5) * 0.5,
      zeta: 0.68,
      near: 0.02,
      draw: ([x, scale], settled) => {
        block.style.transform = settled ? "" : `translateX(${x.toFixed(1)}px) scaleX(${Math.max(0.02, scale).toFixed(3)})`;
        block.style.opacity = settled ? "" : String(Math.min(1, Math.max(0, scale * 1.6)));
      }
    });
  });
}

/**
 * What is left of today as a picture: one strip to scale, from this hour on. Blocks are events, the stripe is the time to
 * leave by, the red box is a clash, dashes are free time. Nothing when the day has nothing left.
 */
export function DayBand({ items, briefs, now }: { readonly items: readonly BriefItem[]; readonly briefs: readonly BriefView[]; readonly now: number }) {
  const zone = useZone();
  const band = bandOf(items, now, zone);
  const strip = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const start = useRef(band === null ? 0 : across(band, now));

  useLayoutEffect(() => {
    if (strip.current === null) return;
    const inner = strip.current;
    land(inner, start.current);
    const timer = setTimeout(() => part(inner.querySelector('[data-clash][data-lane="0"]'), inner.querySelector('[data-clash][data-lane="1"]')), 520);

    return () => clearTimeout(timer);
  }, []);

  if (band === null) return null;

  const { timed, clash, free } = band;
  const settled = clash === null ? undefined : settledClash(clash, briefs.filter((brief) => sameDay(brief.at, now, zone)));
  const at = Math.max(0, timed.findIndex((each) => (picked === null ? each.from > now : each.id === picked)));
  const chosen = timed[at];
  const hours = Array.from({ length: Math.round((band.to - band.from) / HOUR) + 1 }, (_, index) => band.from + index * HOUR);
  const rows = 1 + Number(timed.some(({ lane }) => lane === 1)) + Number(timed.some(({ type }) => type === "window"));

  const choose = (id: string) => {
    setPicked(id);
    const block = strip.current?.querySelectorAll<HTMLElement>(".band-block")[timed.findIndex((each) => each.id === id)];
    const view = strip.current?.parentElement;

    if (block && view) view.scrollLeft = Math.max(0, Math.min(view.scrollLeft, block.offsetLeft - 12), block.offsetLeft + block.offsetWidth - view.clientWidth + 48);
  };

  // SAFETY: CSSProperties names no custom property; React writes one to the style as it is.
  const scale = { "--hours": hours.length - 1 } as CSSProperties;

  return (
    <section className="band" aria-label="The rest of today" data-piece>
      <div className="band-view">
        <div ref={strip} className="band-strip" data-rows={rows} data-lanes={timed.some(({ lane }) => lane === 1) ? 2 : 1} style={scale}>
          <Water band={band} calm={clash === null || settled !== undefined} />
          {hours.map((hour, index) => (
            <span key={hour} className="band-hour" style={{ left: `${across(band, hour)}%` }}>
              {hourOf(hour, zone, index === 0)}
            </span>
          ))}
          {free.map((each) => (
            <div key={each.from} className="band-free" style={span(band, each)}>
              <span>free {lengthOf(each.to - each.from)}</span>
            </div>
          ))}
          {clash === null ? null : <ClashZone band={band} clash={clash} settled={settled} />}
          {timed.map((each) => (
            <Block key={each.id} band={band} each={each} clashing={settled === undefined && (each === clash?.first || each === clash?.second)} chosen={each === chosen} onChoose={() => choose(each.id)} />
          ))}
          <div className="band-now" style={{ left: `${across(band, now)}%` }}>
            <span>{clockWords(now)}</span>
          </div>
        </div>
      </div>
      {chosen === undefined ? null : <Readout each={chosen} now={now} onStep={(by) => choose(timed[(at + by + timed.length) % timed.length]?.id ?? chosen.id)} />}
    </section>
  );
}
