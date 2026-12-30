/** Run by Bun from bun-stop.test.ts: the cloud runner's Claude and ChatGPT answers, on a port it prints. */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { openClaudeBridge } from "../../cli/runner/claude-bridge.ts";
import { chatgpt } from "../../cli/runner/cloud.ts";

const bridge = openClaudeBridge({ executable: process.argv[2] ?? "" });

/** ChatGPT, answering without end until it is cancelled. */
const upstream: typeof fetch = async (_url, init) => {
  init?.signal?.addEventListener("abort", () => console.log("chatgpt cancelled"));

  return new Response(new ReadableStream({ start: (controller) => controller.enqueue(new TextEncoder().encode("data: 1\n\n")) }));
};

const server = createServer((request, response) => {
  void (request.url === "/claude" ? bridge.stream(request, response) : chatgpt(request, response, upstream)).catch(() => response.destroy());
});

server.listen(0, "127.0.0.1", () => {
  // SAFETY: a server listening on a TCP port has an AddressInfo address.
  console.log(`port ${(server.address() as AddressInfo).port}`);
});
