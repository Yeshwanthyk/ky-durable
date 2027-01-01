# 6 · Cloudflare limits and price

## 1. Answer

unkernel.wasm is 12.73 MiB (4.76 MiB gzip), ky's built Worker 13.00 MiB, both uncompressed, against a 64 MiB uncompressed limit with no compressed cap, so they fit. Runtime WebAssembly compilation is blocked in Workers (why unkernel's JIT stays off); JSPI works though undocumented, and Dynamic Workers accept `{ wasm: ArrayBuffer }` modules, so unkernel can be supplied at runtime. A 128 MB Durable Object costs $0.00576 per awake hour versus $0.04–0.07 for ky's standard-1 container, and unkernel can live in a second Worker or Dynamic Worker (or DO facet) in its own isolate, leaving ky's bundle and memory untouched.

## 2. Findings

### Bundle size

- Workers limits (https://developers.cloudflare.com/workers/platform/limits/): `Worker size (uncompressed) | 64 MiB`; "There is no compressed size limit. Only the uncompressed bundle size counts." Old 3/10 MiB compressed cap gone.
- `npm pack unkernel@0.3.0-261211-8c60aa6` in `mktemp -d`, `gzip -9 -c`: `dist/unkernel.wasm` 13,346,400 B → **4,993,794 B** (`virgl.wasm` 490,165→187,996, `kwvk-naga.wasm` 1,478,369→463,077).
- ky Worker build (`cli/compile.ts:16` `BUILT = dist/ky`): `dist/ky` (36 files) **13,634,407 B (13.00 MiB)**; `index.js` 4,916,568 B; gzip sum 3,010,718 B.
- Same Worker total: 25.73 MiB < 64 MiB. Static assets separate. Startup time (1 s) tighter.

### Memory, isolate sharing

- Limits, Memory: "Each isolate can consume up to 128 MB of memory, including the JavaScript heap and WebAssembly allocations. This limit is per-isolate, not per-invocation." Wasm linear memory counts.
- DO pricing (https://developers.cloudflare.com/durable-objects/platform/pricing/), note 5: "If your account creates many instances of a single Durable Object class, Durable Objects may run in the same isolate on the same physical machine and share the 128 MB of memory… still billed as if… allocated a full 128 MB." Two DOs of one class can share isolate and 128 MB.
- Dynamic Worker API reference (https://developers.cloudflare.com/dynamic-workers/api-reference/): "When the loader sees an ID for the first time, it creates a new isolate." A Dynamic Worker has its own isolate; facet/supervisor sharing is unverified.

### CPU

- Workers limits: Paid CPU `5 min (default: 30 seconds)` per request.
- DO limits (https://developers.cloudflare.com/durable-objects/platform/limits/): `CPU per request | 30 seconds (default) / configurable to 5 minutes of active CPU time`; note 4: "Each incoming HTTP request or WebSocket *message* resets the remaining available CPU time to 30 seconds… more than 30 seconds of compute between incoming network requests" raises eviction risk. Raise via `limits.cpu_ms` (computerplease: 300000). DO bills wall-clock duration, not CPU.

### Runtime WebAssembly and JSPI

- Web standards (https://developers.cloudflare.com/workers/runtime-apis/web-standards/): "For security reasons, the following are not allowed: `eval()`, `new Function`, `WebAssembly.compile`, `WebAssembly.compileStreaming`, `WebAssembly.instantiate` with a buffer parameter, `WebAssembly.instantiateStreaming`." WebAssembly page: "only supports pre-compiled modules."
- Local workerd 1.20261001.1 test: `WebAssembly.Suspending`/`promising` exist; `new WebAssembly.Module(bytes)` and `WebAssembly.compile(...)` throw `Wasm code generation disallowed by embedder`. unkernel's JIT compiles hot guest code "to wasm while it runs" (README; `js/core/kernel.ts` `jit?: boolean`); computerplease `src/tenant.ts:210` sets `jit: false`.
- JSPI: **not found** in Workers docs (`grep -i jspi` on workers llms-full → 0). Local workerd test with precompiled `.wasm` import returned `{"isModule":true,"jspi":42}` via `Suspending` + `promising`; workerd PR #4028 "Support JSPI in durable objects" merged 2025-04-25; computerplease ships on it.
- Dynamic Workers getting-started (https://developers.cloudflare.com/dynamic-workers/getting-started/): "Pass compiled Wasm binaries as `{ wasm: ArrayBuffer }` module objects." API reference: `{wasm: ArrayBuffer}` is "A compiled WebAssembly (Wasm) module." So the loader compiles wasm bytes supplied at runtime, but inside the Dynamic Worker `WebAssembly.compile`/`new WebAssembly.Module` stay restricted (Dynamic Worker eval policy unverified); the JIT cannot run.
- Dynamic Workers limits: 4 concurrent per request, 10 per DO. Pricing: 1,000 unique workers/month included, +$0.002/worker/day; requests 10M/month +$0.30/M; CPU 30M ms/month +$0.02/M (includes startup).

### Pricing; awake-hour comparison

DO paid: requests 1M/month included, +$0.15/M; duration 400,000 GB-s/month included, +$12.50/M GB-s (billed as 128 MB regardless of use); rows read 25B/month included, +$0.001/M; rows written 50M/month included, +$1.00/M; stored data 5 GB-month included, +$0.20/GB-month. Workers Paid minimum $5/month.

- One awake hour, 128 MB DO: 3,600 s × 128 MB / 1 GB = **460.8 GB-s** → **$0.00576/h**.
- ky container: [docs/multi-sandbox.md:310-315](../../multi-sandbox.md) "Total | about $0.04-0.07" per awake hour — DO **~7–12× cheaper**.
- 400,000 GB-s included = 868 awake hours; one DO awake 24/7 (720 h = 331,776 GB-s) fits included. Rows written matter mainly for SQLite swap.

### Second Worker / worker_loaders

- Second Worker: separate script/isolate via Service binding/RPC; docs advise "Split functionality across multiple Workers using Service bindings". Same 128 MB limit and possible isolate sharing in its DO class, but ky's bundle/isolates stay untouched.
- worker_loaders (ky already has `worker_loaders: [{ binding: "LOADER" }]`, `wrangler.jsonc:23`): pass unkernel.wasm as `{wasm: ArrayBuffer}` to a Dynamic Worker with stable `LOADER.get(id, …)`, or DO Facets (`ctx.facets.get`) for a DO child with its own SQLite. ky's bundle unchanged; Dynamic Worker has its own 128 MB isolate.

## 3. Blockers, worst first

1. 128 MB isolate includes wasm linear memory + JS heap: 64 MiB guest + swap + host JS must fit; same-class DOs can share it. A second Worker/Dynamic Worker contains this.
2. 5-minute max CPU (30 s default): a session is one long JSPI call; resets only on incoming HTTP/WebSocket; needs lease/restart.
3. JIT unavailable (runtime wasm compile blocked): interpreter only.
4. JSPI undocumented.
5. SQLite swap consumes rows written/storage.

## 4. Open questions

- Dynamic Worker code-size limit: not found (presume 64 MiB; unverified).
- Facet/supervisor memory sharing; `WebAssembly.compile`/eval inside Dynamic Workers: undocumented.
- unkernel 0.3.0 resident memory with 64 MiB guest + swap in one isolate: unmeasured.
