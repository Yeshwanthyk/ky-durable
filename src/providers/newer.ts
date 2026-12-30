import type { Api, Model } from "@earendil-works/pi-ai";

type Row = Pick<Model<Api>, "id" | "name"> & Partial<Pick<Model<Api>, "input" | "inputLimits">>;

/** Models released since ky's pi-ai, by the id of the one in its catalogue each is priced and sent like. */
const NEWER = new Map<string, Row>([
  ["claude-opus-5-5", { id: "claude-opus-5-6", name: "Claude Opus 5.6" }],
  ["claude-sonnet-5-5", { id: "claude-sonnet-5-6", name: "Claude Sonnet 5.6" }],
  ["gpt-6.2-astra", { id: "gpt-6.3-astra", name: "GPT-6.3 Astra" }],
  ["glm-5.3", {
    id: "glm-5.4",
    name: "GLM-5.4",
    input: ["text", "image"],
    inputLimits: { images: { resize: { maxWidth: 2000, maxHeight: 2000, maxBytes: 4_718_592, jpegQuality: 80 } } }
  }]
]);

/** pi-ai's catalogue with the newer models in it, each before the one it is like. One pi-ai has itself is left as pi-ai has it. */
export function withNewer<M extends Pick<Model<Api>, "id" | "name">>(catalog: readonly M[]): M[] {
  return catalog.flatMap((model) => {
    const newer = NEWER.get(model.id);

    return newer && !catalog.some((each) => each.id === newer.id) ? [{ ...model, ...newer }, model] : [model];
  });
}
