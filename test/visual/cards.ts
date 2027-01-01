/**
 * `pnpm visual:cards [--cards <file>] [--out <dir>]`: a screenshot of each
 * card in cards.json as ky's web app draws it, at phone and tablet width, light and dark, then contact sheets
 * of them to look over. A card is its `name`, the question it answers (`ask`) and the `ui` tool's arguments.
 *
 * It starts a fresh local stack as capture.ts does and sends each card through the composer's `tool` prompt,
 * so it passes the tool's own checks; one the tool refuses, or an error in the page's console, fails the run.
 * `--cards` draws other cards: card-colors.json beside it (one line and one stacked bar in every colour), or
 * those a run of test/eval/cards saved.
 */
import { chromium, type Browser, type Page } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { accessCookie } from "../../src/tests/fake-access.ts";
import { REPO, useStack } from "../harness/stack.ts";

type Sample = { readonly name: string; readonly ask: string; readonly ui: { readonly title?: string; readonly subtitle?: string; readonly blocks?: ReadonlyArray<{ readonly src?: string; readonly site?: string }> } };

const WIDTHS = [700, 390];

const MODES = ["dark", "light"] as const;

/** One card's shot in one mode and width. */
const fileOf = (name: string, mode: string, width: number) => `${name}-${mode}-${width}.png`;

const option = (name: string, fallback: string) => {
  const at = process.argv.indexOf(name);

  return at === -1 ? fallback : path.resolve(process.argv[at + 1] ?? "");
};

/** The chat keeps only the cards near the screen, so one is known by its words, not its place. */
const slotOf = (page: Page, { title = "", subtitle = "" }: Sample["ui"]) => page.locator(".ui-card-slot", { hasText: title }).filter({ hasText: subtitle }).last();

async function shootCard(page: Page, { name, ui }: Sample, out: string): Promise<void> {
  const composer = page.getByRole("textbox", { name: "Message" });
  await composer.fill(`tool ui ${JSON.stringify(ui)}`);
  await composer.press("Enter");
  const slot = slotOf(page, ui);
  await slot.locator(".ui-card:not([aria-busy=true])").waitFor();
  // The card takes taps once the turn is over, as the user sees it.
  await page.waitForTimeout(700);

  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 1000 });

    for (const mode of MODES) {
      await page.evaluate((next) => {
        document.documentElement.dataset.mode = next;
        document.documentElement.style.colorScheme = next;
      }, mode);
      await slot.scrollIntoViewIfNeeded();
      await page.waitForTimeout(200);
      await slot.screenshot({ path: path.join(out, fileOf(name, mode, width)), animations: "disabled" });
    }
  }
}

const escaped = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;");

/** One picture of many shots, each under its question. */
async function sheet(browser: Browser, out: string, name: string, samples: readonly Sample[], mode: string, width: number): Promise<void> {
  const cells = samples.map((sample) => `<figure><figcaption>${escaped(sample.ask)}</figcaption><img src="${fileOf(sample.name, mode, width)}" width="${width - 32}"></figure>`).join("");
  const colors = mode === "dark" ? "background:#161616;color:#a3a3a3" : "background:#f6f6f6;color:#666";
  const file = path.join(out, `${name}.html`);
  writeFileSync(file, `<!doctype html><meta charset="utf-8"><body style="margin:24px;${colors};font:13px system-ui;columns:3;column-gap:24px"><style>figure{margin:0 0 28px;break-inside:avoid}figcaption{margin:0 0 8px;text-align:right}img{display:block;max-width:100%}</style>${cells}`);
  const page = await browser.newPage({ viewport: { width: Math.min(2000, (width + 24) * 3), height: 900 }, deviceScaleFactor: 1.5 });
  await page.goto(pathToFileURL(file).href);
  await page.screenshot({ path: path.join(out, `${name}.png`), fullPage: true });
  await page.close();
}

/** Every card's shots, from one chat; what the page logs as an error goes in `errors`. */
async function shootAll(browser: Browser, url: string, samples: readonly Sample[], out: string, errors: string[]): Promise<void> {
  const context = await browser.newContext({ baseURL: url, viewport: { width: 700, height: 1000 }, deviceScaleFactor: 2, reducedMotion: "reduce", locale: "en-US", timezoneId: "UTC" });
  await context.addCookies([await accessCookie(url)]);
  const page = await context.newPage();
  // The eval has no picture or page behind its cards; only those may be missing.
  const madeUp = (at: string) => process.argv.includes("--cards") && samples.some(({ ui }) => ui.blocks?.some(({ src, site }) => [src, site].some((made) => made !== undefined && at.includes(made))));
  page.on("console", (message) => (message.type() === "error" && !(message.text().includes("404") && madeUp(message.location().url)) ? errors.push(message.text()) : undefined));
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await page.getByRole("button", { name: /^ky: Connected/ }).waitFor();

  for (const sample of samples) {
    // A card that did not draw leaves what the page showed: the tool's refusal is in the chat.
    await shootCard(page, sample, out).catch(async (error: Error) => {
      await page.screenshot({ path: path.join(out, "failed.png") });

      throw error;
    });
    console.log(sample.name);
  }
}

async function main(): Promise<void> {
  const out = option("--out", path.join(REPO, "test-results/cards"));
  const from = option("--cards", path.join(import.meta.dirname, "cards.json"));
  // SAFETY: the file is this folder's own fixture or one a cards eval wrote, both lists of samples.
  const samples = JSON.parse(readFileSync(from, "utf8")) as readonly Sample[];
  const group = path.basename(from, ".json");
  mkdirSync(out, { recursive: true });
  const stack = await useStack(path.join(out, "stack"));
  const browser = await chromium.launch({ channel: "chrome" });
  const errors: string[] = [];

  try {
    await shootAll(browser, stack.url, samples, out, errors);

    for (const mode of MODES) for (const width of WIDTHS) await sheet(browser, out, `${group}-${mode}-${width}`, samples, mode, width);
  } finally {
    await browser.close();
    await stack.stop();
  }

  if (errors.length > 0) throw new Error(`The page logged ${errors.length} errors:\n${errors.join("\n")}`);
}

await main();
