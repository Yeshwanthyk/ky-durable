import { describe, expect, it } from "vitest";
import { client } from "../../vite.client.ts";

function vendorTest(): (id: string) => boolean {
  const output = client.build?.rolldownOptions?.output;

  if (!output || Array.isArray(output)) throw new Error("expected one rolldown output");

  const splitting = output.codeSplitting;

  if (!splitting || splitting === true || !("groups" in splitting)) throw new Error("expected codeSplitting groups");

  const vendor = splitting.groups?.find((group) => group.name === "vendor");
  const test = vendor?.test;

  if (!(test instanceof Function)) throw new Error("expected vendor group test");

  return (id) => test(id) === true;
}

describe("client vendor chunk", () => {
  it("keeps pele out of the eager vendor chunk so diagrams load lazily", () => {
    const inVendor = vendorTest();

    expect(inVendor("/repo/node_modules/react/index.js")).toBe(true);
    expect(inVendor("/repo/node_modules/@pierre/words/dist/index.js")).toBe(true);
    expect(inVendor("/repo/node_modules/pele/dist/esm/lazy.js")).toBe(false);
    expect(inVendor("/repo/node_modules/.pnpm/pele@1.6.0/node_modules/pele/dist/esm/diagrams/flowchart.js")).toBe(false);
  });
});
