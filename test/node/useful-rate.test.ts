import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import type { VerdictView } from "../../src/dreaming/contract.ts";
import { UsefulRate, VerdictContext } from "../../src/ui/PostVerdict.tsx";

it("lists the last ten ratings, newest first, with their reasons under the useful figure", () => {
  const rated = Array.from({ length: 12 }, (_, n): VerdictView => ({ item: `look:${n}`, text: `Post ${n}`, verdict: n === 0 ? "not-useful" : "useful", reason: n === 0 ? "I knew" : null }));

  const html = renderToStaticMarkup(
    createElement(
      VerdictContext.Provider,
      { value: { verdicts: Object.fromEntries(rated.map((each) => [each.item, each])), rate: { useful: 11, judged: 12 }, onJudge: async () => undefined } },
      createElement(UsefulRate)
    )
  );

  expect(html).toContain("92% · 11 of 12");
  expect(html.match(/Post \d+/g)).toEqual(rated.slice(0, 10).map((each) => each.text));
  expect(html).toContain("I knew");
});
