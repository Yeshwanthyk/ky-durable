// The Desk's motion: springs and gradient noise from zerolang (github.com/vercel-labs/zerolang, Apache-2.0), unchanged
// builds of its `spring_damper_crit_f32` and `noise_grad_2d`. They only compute; the page draws. What is laid out is
// always the settled frame, so without WebAssembly, or with reduced motion, nothing is missing.
const SPRING =
  "AGFzbQEAAAABCAFgA39/fwF/AwIBAAUEAQEBAQcjAgZtZW1vcnkCABZzcHJpbmdfZGFtcGVyX2NyaXRfZjMyAAAK5AIB4QICAn8KfSABQYACSwRAQQEPCyAAQYCABCABQQZ0a0sEQEEBDwsgAr4hBQJAA0AgAyABTw0BIAAgA0EGdGoiBEHA/wNLBEBBAQ8LIAQqAgwhBiAFIAWSIAQqAhyUIAaUQwAAgD+SIQcgBiAGlCAFlCIIIAWUIQkgByAJkiIKQwAAAABeBEBDAACAPyAKlSELIAQqAgAhDCAEKgIQIQ0gBCoCICEOIAQgDCAHlCANIAWUkiAOIAmUkiALlDgCACAEIA0gDiAMkyAIlJIgC5Q4AhAgBCoCBCEMIAQqAhQhDSAEKgIkIQ4gBCAMIAeUIA0gBZSSIA4gCZSSIAuUOAIEIAQgDSAOIAyTIAiUkiALlDgCFCAEKgIIIQwgBCoCGCENIAQqAighDiAEIAwgB5QgDSAFlJIgDiAJlJIgC5Q4AgggBCANIA4gDJMgCJSSIAuUOAIYCyADQQFqIQMMAAsLQQAPCw==";

const NOISE =
  "AGFzbQEAAAABCAFgA39/fwF/AwIBAAUEAQEBAQcaAgZtZW1vcnkCAA1ub2lzZV9ncmFkXzJkAAAKmwQBmAQCBn8RfSAAQfD/A0sEQEEADwsgAUHw/wNLBEBBAA8LIAEqAgAiCY4iGaghAyAJIBmTIQkgASoCBCIKjiIZqCEEIAogGZMhCiACQYGP968FbCEFIAkgCZQiGSAJlCAJQwAAwEAgCZRDAABwQZOUQwAAIEGSlCELQwAA8EEgGZQgCUMAAIA/kyIZIBmUlCENIAogCpQiGSAKlCAKQwAAwEAgCpRDAABwQZOUQwAAIEGSlCEMQwAA8EEgGZQgCkMAAIA/kyIZIBmUlCEOQwAAAAAhD0MAAAAAIRBDAAAAACERQQAhBgJAA0AgBkEETw0BIAZBAXEhByAGQQF2IQggAyAHakGxz9myAWwgBCAIakGv1tO+AmxqIAVqIgggCEENdnNB4b7G3wRsIQggCEH/AXFBgAFrskMAAAA8lCESIAhBCHZB/wFxQYABa7JDAAAAPJQhEyAHBEAgCUMAAIA/kyEYIAshFCANIRUFIAkhGEMAAIA/IAuTIRQgDYwhFQsgBkECcQRAIApDAACAP5MhGSAMIRYgDiEXBSAKIRlDAACAPyAMkyEWIA6MIRcLIBIgGJQgEyAZlJIhGCAPIBggFJQgFpSSIQ8gECASIBSUIBggFZSSIBaUkiEQIBEgEyAWlCAYIBeUkiAUlJIhESAGQQFqIQYMAAsLIAAgDzgCACAAIBA4AgQgACAROAIIIABDAAAAADgCDCAACw==";

/** Up to three values that move together. */
type Three = readonly [number, number, number];

type Springs = { readonly memory: WebAssembly.Memory; readonly spring_damper_crit_f32: (at: number, count: number, dtBits: number) => number };

type Noise = { readonly memory: WebAssembly.Memory; readonly noise_grad_2d: (out: number, at: number, seed: number) => number };

function load<T extends WebAssembly.Exports>(source: string): T | null {
  try {
    const bytes = Uint8Array.from(atob(source), (char) => char.charCodeAt(0));

    // SAFETY: the bytes are the constants above, whose exports are what T names.
    return new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports as T;
  } catch {
    return null;
  }
}

/** A module, built the first time it is asked for. */
function once<T extends WebAssembly.Exports>(source: string): () => T | null {
  let made: T | null | undefined;

  return () => (made === undefined ? (made = load<T>(source)) : made);
}

const springs = once<Springs>(SPRING);

const noises = once<Noise>(NOISE);

const word = new DataView(new ArrayBuffer(4));

/** A float's bits, as the module takes its time step. */
function bitsOf(value: number): number {
  word.setFloat32(0, value);

  return word.getInt32(0);
}

/** Smooth noise at a point, about -1 to 1; 0 everywhere without the module. */
export function noiseAt(x: number, y: number, seed: number): number {
  const module = noises();

  if (module === null) return 0;
  const cells = new Float32Array(module.memory.buffer);
  cells[0] = x;
  cells[1] = y;
  module.noise_grad_2d(16, 0, seed);

  return cells[4] ?? 0;
}

type Spring = {
  /** What moves: a new spring on the same one takes its place. */
  readonly on: object;
  /** Which of its moves this is, when it can make two at once: only the same one is replaced. */
  readonly move?: string;
  readonly from: Three;
  readonly to: Three;
  readonly velocity?: Three;
  /** Its speed. */
  readonly omega: number;
  /** Under 1 it overshoots. */
  readonly zeta: number;
  /** How near is there. */
  readonly near: number;
  /** Draws a frame; the last one is `settled`, exactly at `to`. */
  readonly draw: (at: Three, settled: boolean) => void;
};

/** One spring's record in the module's memory: position, speed, velocity, damping, target; 16 floats. */
const RECORD = 16;

const MOST = 200;

const moving: Spring[] = [];

let frame = 0;

let last = 0;

const still = () => springs() === null || document.hidden || window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Writes a spring's start where its record goes. */
export function place(cells: Float32Array, index: number, { from, to, velocity = [0, 0, 0], omega, zeta }: Pick<Spring, "from" | "to" | "velocity" | "omega" | "zeta">): void {
  cells.set([...from, omega, ...velocity, zeta, ...to], index * RECORD);
}

/** Moves the first `count` records on by `seconds`. */
export function step(count: number, seconds: number): Float32Array | null {
  const module = springs();

  if (module === null) return null;
  module.spring_damper_crit_f32(0, count, bitsOf(seconds));

  return new Float32Array(module.memory.buffer);
}

const there = (cells: Float32Array, base: number, near: number) =>
  [0, 1, 2].every((axis) => Math.abs((cells[base + axis] ?? 0) - (cells[base + 8 + axis] ?? 0)) < near && Math.abs(cells[base + 4 + axis] ?? 0) < near * 14);

/** Takes a spring out; the last record moves into its place. */
function drop(index: number): void {
  const module = springs();
  const end = moving.pop();

  if (module === null || end === undefined || index === moving.length) return;
  new Float32Array(module.memory.buffer).copyWithin(index * RECORD, moving.length * RECORD, (moving.length + 1) * RECORD);
  moving[index] = end;
}

function settle(index: number): void {
  const spring = moving[index];
  drop(index);
  spring?.draw(spring.to, true);
}

const valueAt = (cells: Float32Array, base: number): Three => [cells[base] ?? 0, cells[base + 1] ?? 0, cells[base + 2] ?? 0];

/** Draws one spring's frame, or settles it when it has arrived or nothing may move. */
function draw(index: number, cells: Float32Array | null): void {
  const spring = moving[index];

  if (cells === null || spring === undefined || there(cells, index * RECORD, spring.near)) settle(index);
  else spring.draw(valueAt(cells, index * RECORD), false);
}

function tick(time: number): void {
  const cells = still() ? null : step(moving.length, last === 0 ? 1 / 60 : Math.min((time - last) / 1000, 1 / 30));
  last = time;

  for (let index = moving.length - 1; index >= 0; index--) draw(index, cells);

  if (moving.length === 0) last = 0;
  frame = moving.length === 0 ? 0 : requestAnimationFrame(tick);
}

/** Sets something going toward where it belongs; it is there at once when nothing may move. */
export function spring(start: Spring): void {
  const module = springs();
  const before = moving.findIndex(({ on, move }) => on === start.on && move === start.move);

  if (before !== -1) drop(before);

  if (module === null || still() || moving.length >= MOST) {
    start.draw(start.to, true);

    return;
  }

  place(new Float32Array(module.memory.buffer), moving.length, start);
  moving.push(start);
  start.draw(start.from, false);

  if (frame === 0) frame = requestAnimationFrame(tick);
}
