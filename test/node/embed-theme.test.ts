import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EMBED_HEAD, PALETTE } from "../../src/sites/embed-theme";
import { tint } from "../../src/ui/charts/scale";

const css = readFileSync(new URL("../../src/chat-kit/chat.css", import.meta.url), "utf8");

/** A chat.css block's custom properties, from its selector's first rule. */
function tokens(selector: string): Map<string, string> {
  const start = css.indexOf(`${selector} {`);
  const body = css.slice(start, css.indexOf("\n}", start));

  return new Map([...body.matchAll(/--([\w-]+):\s*([^;]+);/g)].map(([, name = "", value = ""]) => [name, value.trim()]));
}

describe("a page's theme in a card", () => {
  it("wears the chat's own colors, in light and dark", () => {
    const light = tokens(":root");
    const dark = tokens('[data-mode="dark"]');

    for (const [token, value] of Object.entries(PALETTE.light)) expect([token, light.get(token)]).toEqual([token, value]);

    for (const [token, value] of Object.entries(PALETTE.dark)) expect([token, dark.get(token)]).toEqual([token, value]);
  });
});

/** How bright a colour is, as WCAG weighs it. */
function light(hex: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255).map((part) => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4));

  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const contrast = (a: string, b: string) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05);

describe("a card's five colours", () => {
  it.each(["light", "dark"] as const)("each read as text on the card, in %s", (mode) => {
    const theme = PALETTE[mode];

    for (const name of ["card-ink", "clay", "moss", "tide", "plum"] as const) expect([name, contrast(theme[name]!, theme.surface!) >= 4.5]).toEqual([name, true]);
  });
});

describe("a page's accent", () => {
  it.each(["light", "dark"] as const)("reads under white text and stands out from the card, in %s", (mode) => {
    const accents = [...EMBED_HEAD.matchAll(/--accent:([^;]+);/g)].map(([, value = ""]) => value);

    expect(accents).toHaveLength(1);
    const [accent = ""] = accents;

    expect(contrast(accent, "#ffffff")).toBeGreaterThanOrEqual(4.5);

    for (const ground of ["surface", "raised"] as const) expect(contrast(accent, PALETTE[mode][ground]!)).toBeGreaterThanOrEqual(3);
  });
});

/** A colour over another at a strength, as the browser mixes them. */
const over = (top: string, ground: string, strength: number) => `#${[1, 3, 5].map((at) => Math.round(Number.parseInt(top.slice(at, at + 2), 16) * strength + Number.parseInt(ground.slice(at, at + 2), 16) * (1 - strength)).toString(16).padStart(2, "0")).join("")}`;

describe("the tints of one colour", () => {
  it.each(["light", "dark"] as const)("tell each part from the next, up to 8 slices, in %s", (mode) => {
    const theme = PALETTE[mode];

    for (const name of ["card-ink", "clay", "moss", "tide", "plum"] as const) {
      for (let count = 2; count <= 8; count++) {
        const parts = Array.from({ length: count }, (_, index) => over(theme[name]!, theme.surface!, tint(index, count)));
        const least = Math.min(...parts.slice(1).map((part, index) => contrast(part, parts[index]!)));

        expect([name, count, least >= 1.25]).toEqual([name, count, true]);

        for (const part of parts) expect(contrast(part, theme.surface!)).toBeGreaterThan(1.2);
      }
    }
  });
});
