import { describe, expect, it } from "vitest";
import { noiseAt, place, step } from "../../src/ui/desk/motion";

const frames = (cells: Float32Array, count: number) => Array.from({ length: count }, () => (step(1, 1 / 60), cells[0] ?? Number.NaN));

describe("the Desk's motion", () => {
  it("brings what it moves to its place, past it on the way when it is loose, never when it is stiff", () => {
    const cells = step(0, 0);

    if (cells === null) throw new Error("the module did not load");
    place(cells, 0, { from: [100, 0, 0], to: [0, 0, 0], omega: 12, zeta: 0.4 });
    const loose = frames(cells, 240);
    place(cells, 0, { from: [100, 0, 0], to: [0, 0, 0], omega: 12, zeta: 1 });
    const stiff = frames(cells, 240);

    expect(Math.abs(loose.at(-1) ?? 100)).toBeLessThan(0.1);
    expect(Math.min(...loose)).toBeLessThan(-5);
    expect(Math.abs(stiff.at(-1) ?? 100)).toBeLessThan(0.1);
    expect(Math.min(...stiff)).toBeGreaterThan(-0.1);
  });

  it("draws the same water for the same day, and it is never flat", () => {
    const line = () => Array.from({ length: 40 }, (_, index) => noiseAt(index * 0.31, 0.4, 5));

    expect(line()).toEqual(line());
    expect(Math.max(...line()) - Math.min(...line())).toBeGreaterThan(0.2);
    expect(Math.max(...line().map(Math.abs))).toBeLessThanOrEqual(1.5);
  });
});
