import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import agents from "agents/vite";
import { defineConfig } from "vite";
import { precache } from "../../sw-precache.ts";
import { client } from "../../vite.client.ts";

/**
 * The local stack: ky's web app and real Worker (src/tests/stack.ts) with
 * fakes at the outside boundary: a fake AI binding, a fake Executor and a
 * fake browser. `pnpm stack` serves it on KY_STACK_PORT (default 8790),
 * behind a fake Access (src/tests/fake-access.ts). Every start gets fresh state in
 * a temporary directory.
 *
 * Ready when `GET /manifest.webmanifest` answers 200. Stop it with Ctrl-C or SIGTERM; the
 * state directory is left for inspection.
 *
 * Built, it is the same stack as production serves it, with the service worker active: `vite build`
 * then `vite preview` with this config and KY_STACK_OUT set to a directory outside dist/, which holds
 * the release (test/harness/built.ts does both).
 */

const repo = path.resolve(import.meta.dirname, "../..");

const port = Number(process.env.KY_STACK_PORT ?? 8790);

/**
 * A scotty session's preview of this port (SCOTTY_HATCH is `https://{port}-<session>.<domain>`):
 * Vite answers only hosts it knows, and refuses any other with 403 ("Blocked request").
 */
const preview = process.env.SCOTTY_HATCH?.replace("{port}", String(port)).replace(/^https?:\/\//, "").split("/")[0];

/** Where a built stack goes; never dist/, which holds the release `pnpm ky` deploys. */
const out = process.env.KY_STACK_OUT;

/** KY_STACK_STATE starts it on a state directory already there (perf/serve.ts copies a seeded one); else a fresh one. */
const state = process.env.KY_STACK_STATE ?? mkdtempSync(path.join(tmpdir(), "ky-stack-"));

console.log(`ky stack: state in ${state}`);

export default defineConfig({
  root: repo,
  plugins: [
    agents(),
    react(),
    cloudflare({
      configPath: path.join(repo, "src/tests/wrangler.jsonc"),
      persistState: { path: state },
      inspectorPort: false,
      // Built, the Worker exports only what workerd takes as an entrypoint.
      ...(out && { config: { main: "stack-built.ts" } })
    }),
    tailwindcss(),
    precache()
  ],
  // The deploy's browser bundle (vite.client.ts), so a built stack loads what production ships.
  environments: { client },
  ...(out && { build: { outDir: out } }),
  server: {
    host: "127.0.0.1",
    port,
    strictPort: true,
    // The Worker answers a site's preflights itself, as on a deploy; Vite's own CORS would answer them first.
    cors: false,
    ...(preview && { allowedHosts: [preview] })
  },
  preview: { host: "127.0.0.1", port, strictPort: true, cors: false },
  resolve: {
    dedupe: [
      "react",
      "react-dom",
      "@earendil-works/chord",
      "@earendil-works/pi-ai",
      "@earendil-works/pi-durable",
      "@earendil-works/pi-telemetry"
    ]
  }
});
