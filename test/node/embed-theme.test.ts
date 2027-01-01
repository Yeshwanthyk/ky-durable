import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PALETTE } from "../../src/sites/embed-theme";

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
