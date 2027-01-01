import { expect, type Locator, type Page, test } from "@playwright/test";
import cards from "../visual/cards.json" with { type: "json" };
import edges from "../visual/card-edges.json" with { type: "json" };
import { accessCookie } from "../../src/tests/fake-access.ts";

/** ky's cards read by hand: a finger, a mouse and the arrows on a chart, a tap on a stat, and the fit on a narrow screen. Their looks are test/visual/cards.ts's. */

type Sample = { readonly name: string; readonly ui: { readonly title?: string; readonly subtitle?: string } };

const SAMPLES: readonly Sample[] = [...cards, ...edges];

const errors: string[] = [];

test.beforeEach(async ({ page }) => {
  errors.length = 0;
  page.on("console", (message) => (message.type() === "error" ? errors.push(message.text()) : undefined));
  page.on("pageerror", (error) => errors.push(error.message));
  await page.context().addCookies([await accessCookie(process.env.KY_STACK_URL!)]);
  await page.goto("/");
  await expect(page.getByRole("button", { name: /^ky: Connected/ })).toBeVisible();
});

test.afterEach(() => {
  expect(errors).toEqual([]);
});

async function show(page: Page, name: string): Promise<Locator> {
  const { ui } = SAMPLES.find((sample) => sample.name === name)!;
  const composer = page.getByRole("textbox", { name: "Message" });
  await composer.fill(`tool ui ${JSON.stringify(ui)}`);
  // On a phone Enter is a new line.
  await page.locator("form", { has: composer }).getByRole("button", { name: "Send", exact: true }).click();
  const card = page.locator(".ui-card", { hasText: ui.title ?? ui.subtitle }).last();
  await expect(card).toHaveAttribute("aria-busy", "false");

  return card;
}

/** A point along the plot of a chart, in the page. */
async function along(plot: Locator, part: number): Promise<{ x: number; y: number }> {
  await plot.scrollIntoViewIfNeeded();
  const box = (await plot.boundingBox())!;

  return { x: box.x + box.width * part, y: box.y + box.height / 2 };
}

test("a mouse and the arrows read a chart, and a stat lights its stretch of it", async ({ page }) => {
  const card = await show(page, "cold");
  const plot = card.getByRole("slider", { name: "Through the day" });
  const reading = card.locator(".ui-reading");

  await expect(plot).toHaveAttribute("aria-valuetext", /^6am to 9pm, .* 0\.\d° to 1\.\d°, .*Snow /);

  await plot.focus();
  await page.keyboard.press("Home");
  await expect(plot).toHaveAttribute("aria-valuetext", /^6am, .*Feels like −2\.\d°$/);
  await page.keyboard.press("ArrowRight");
  await expect(reading).toContainText("7am");
  await expect(card.getByRole("button", { name: /Drop-off/ })).toHaveAttribute("data-lit", "true");
  await page.keyboard.press("End");
  await expect(plot).toHaveAttribute("aria-valuetext", /^9pm, .*Light snow$/);
  await page.keyboard.press("Escape");
  await expect(reading).toHaveText("Through the day");
  // The ring that shows where the keyboard is.
  expect(await plot.evaluate((element) => getComputedStyle(element).outlineStyle)).not.toBe("none");

  const { x, y } = await along(plot, 0.5);
  await page.mouse.move(x, y);
  await expect(reading).toContainText(/1[23]?pm/);
  await page.mouse.move(0, 0);
  await expect(reading).toHaveText("Through the day");

  const pickup = card.getByRole("button", { name: /Pickup/ });
  await pickup.click();
  await expect(pickup).toHaveAttribute("aria-pressed", "true");
  await expect(reading).toContainText("Pickup · 2pm–4pm");
  await pickup.click();
  await expect(pickup).toHaveAttribute("aria-pressed", "false");
});

test("bars step by arrow and by tap", async ({ page }) => {
  const card = await show(page, "travel");
  const bars = card.getByRole("listbox", { name: "Door to door" });
  await bars.focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(card.getByRole("option", { name: /^Drive/ })).toHaveAttribute("aria-selected", "true");
  await expect(card.locator(".ui-reading")).toContainText("Drive · Outside 6 min · Inside 9 min");
  await card.getByRole("option", { name: /^Bus/ }).click();
  await expect(card.locator(".ui-reading")).toContainText("Bus · Outside 11 min");
});

/** Every colour painted in a card, as `property: rgb(…)`, that reads as blue. */
const blues = (card: Locator) =>
  card.evaluate((root) => {
    const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;

    const blue = (color: string) => {
      canvas.clearRect(0, 0, 1, 1);
      canvas.fillStyle = color;
      canvas.fillRect(0, 0, 1, 1);
      const [r = 0, g = 0, b = 0, a = 0] = canvas.getImageData(0, 0, 1, 1).data;

      return a > 20 && b - r > 40 && b - g > 15;
    };

    const painted = ["color", "background-color", "border-top-color", "outline-color", "fill", "stroke", "caret-color", "accent-color"];

    return [root, ...root.querySelectorAll("*")].flatMap((element) => {
      const style = getComputedStyle(element);

      return painted.flatMap((name) => {
        const value = style.getPropertyValue(name);

        return value !== "auto" && value !== "none" && blue(value) ? [`${element.className} ${name}: ${value}`] : [];
      });
    });
  });

test.describe("on a phone", () => {
  test.use({ viewport: { width: 340, height: 800 }, hasTouch: true });

  test("a finger reads a chart where it taps and as it drags, and the reading stays", async ({ page }) => {
    const card = await show(page, "sleep");
    const plot = card.getByRole("slider", { name: "Hours asleep" });
    const reading = card.locator(".ui-reading");
    const tap = await along(plot, 0.98);
    await page.touchscreen.tap(tap.x, tap.y);
    await expect(reading).toContainText("Sun 20 · 7.3 h");

    const touch = await page.context().newCDPSession(page);
    const from = await along(plot, 0.9);
    await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] });

    for (const part of [0.7, 0.5, 0.42]) await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [await along(plot, part)] });

    await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    // The night with no reading says so.
    await expect(reading).toContainText("Sat 12 · no data");
  });

  test("every card fits at 340px and at large text, and none has blue in it", async ({ page }) => {
    test.setTimeout(120_000);
    // Each chart is looked at drawn, not as it draws itself in.
    await page.emulateMedia({ reducedMotion: "reduce" });

    for (const { name } of SAMPLES) {
      const card = await show(page, name);
      const moving = await card.evaluate((root) => root.getAnimations({ subtree: true }).flatMap((each) => (each instanceof CSSAnimation ? [each.animationName] : [])));

      expect.soft(moving, `${name} with motion off`).toEqual([]);

      for (const scale of ["1", "1.5"]) {
        await page.evaluate((next) => document.documentElement.style.setProperty("--text-scale", next), scale);
        await page.waitForTimeout(150);

        const over = await card.evaluate((root) => {
          const edge = root.getBoundingClientRect();

          return [...root.querySelectorAll("*")].flatMap((element) => {
            const box = element.getBoundingClientRect();

            // A table scrolls inside itself, and words for a screen reader are off the page.
            const out = box.width > 1 && (box.right > edge.right + 1 || box.left < edge.left - 1) && element.closest(".ui-said, .ui-table, table") === null;

            return out ? [`${element.tagName}.${element.getAttribute("class")} ${element.textContent?.slice(0, 30)}`] : [];
          });
        });

        expect.soft(over, `${name} at ${scale}`).toEqual([]);

        if (process.env.KY_SHOTS) await card.screenshot({ path: `${process.env.KY_SHOTS}/340-${name}-${scale}.png` });
      }

      await page.evaluate(() => document.documentElement.style.removeProperty("--text-scale"));

      for (const mode of ["light", "dark"]) {
        await page.evaluate((next) => {
          document.documentElement.dataset.mode = next;
        }, mode);
        await card.locator("button, [tabindex='0'], input, textarea").first().focus({ timeout: 300 }).catch(() => undefined);
        expect.soft(await blues(card), `${name} in ${mode}`).toEqual([]);
      }
    }
  });
});
