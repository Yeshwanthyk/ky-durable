# 5 · unkernel upstream health and direction

## 1. Answer in 3 sentences

unkernel is very active but has no workerd/Cloudflare target: 193 commits landed from computerplease's pin 3b71fa5 to release 0.3.0-261211-8c60aa6, and 145 more since, yet the only Cloudflare Workers PR (#170) was closed unmerged; 0.3.0 still copies whole guest memory for snapshots and calls `Atomics.waitAsync` unguarded. Two of computerplease's three workarounds are obsolete — the leak is fixed by f06079e (#141) and CONFIG_SWAP/ZRAM/ZSWAP are in the stock defconfig (4f9dc94, #120) — but the `Atomics.waitAsync` guard is still needed, and snapshots cannot fit a 128 MB isolate without #170's or #284/#400's copy-free API. A guest also stops advancing when the request that woke it ends (#400), ky's main DO blocker.

## 2. Findings with evidence

**Changes 3b71fa5 → 8c60aa6 (2026-12-11) and since.** `compare/3b71fa5...8c60aa6` = 193 commits: Linux 7.3.8 (#240), guest swap (#120), JIT rework (#135), SMP bringup, snapshot fixes (#134, #180, #209, #253, #87, #85), Node 24.20 (#324), version bump (73856e9). Since: 145 commits to HEAD 9734344 (2026-12-31): x86-64 beside arm64 (#100), WASI `posix_v0`/`linux_v0` (#486), JIT series (#532), restore-stopper fix (#531). No newer SDK release (newest tag v0.3.0-261211; graphics-v0.3.0-261230 is a graphics asset release).

**Leak patch: fixed upstream.** f06079e `js: unwind a stopped kernel's stacks so that it can be collected (#141)` (2026-12-01) is in 0.3.0 (`compare/f06079e...8c60aa6` → ahead_by 116). Current source implements every hunk of computerplease's patch: kernel exit unwinds all parked stacks (`js/core/kernel.ts:532-534`: `for (const task of [...this.resumers.keys()]) dropStack(this.resumers, task); this.wake()`), suspending imports and switch/snapshot-stop return `stackDropped()` (`js/core/wasi.ts:498,537-544`; `js/core/kernel.ts:1331,1388-1392`). Upstream comment: "V8 keeps a suspended stack as a garbage-collection root".

**Swap kernel build: no longer needed.** `git show 8c60aa6:kernel/patches/linux/wasm-add-kw_defconfig.patch` lines 91-97: `CONFIG_SWAP=y`, `CONFIG_ZSMALLOC=y`, `CONFIG_ZRAM=y`, `CONFIG_ZRAM_BACKEND_LZ4=y`, `CONFIG_ZRAM_DEF_COMP_LZ4=y`, `CONFIG_ZSWAP=y`, `CONFIG_ZSWAP_COMPRESSOR_DEFAULT_LZ4=y`. Added by 4f9dc94 (#120, Dec 8), ancestor of 8c60aa6; SDK options `zram`/`zswap` at `docs/1.sdk/16.options.md:35-36` in the tag. Stock config lacks computerplease's LZO extras; LZ4 is present.

**`Atomics.waitAsync`: not handled upstream.** At HEAD `js/core/wasi.ts:114-124` `shortWait()` still does `const r = Atomics.waitAsync(...); if (r.async) void r.value.then(done);`, called from `poll_oneoff` (`wasi.ts:530`); same at 8c60aa6 (`:521`). No workerd check exists. PR #170 (vakharwalad23, closed 2026-12-03, `mergedAt: null`) says workerd "settles it outside the request's I/O context, where it threw and left the guest parked" and disables the short wait on workerd. Unmerged, so `src/host/wait-async.ts` is still required.

**No workerd/Cloudflare target.** Grep finds no `workerd`/`cloudflare` code (only an unrelated R2 comment in `web/src/apps/ue.ts:14`). `gh pr search cloudflare` → only #170 (closed). Issue #400 (espetro, open 2026-12-20) proposes designing serverless lifetime; espetro works in a personal fork.

**Snapshots.** `snapshot()` parks every task and copies guest memory via `copySnapshotMemory(...)` (`js/core/kernel.ts:1218`); `decodeSnapshot()` "allocates a buffer of the whole guest memory"; `encodeSnapshot()` drops zero 64 KiB chunks (`js/core/snapshot.ts:489`; README). Encoded idle-shell sizes: 22 MiB at 512 MiB guest, 46 MiB at 2 GiB, 76 MiB at 4 GiB (`docs/1.sdk/14.snapshots.md`). 0.3.0 `unkernel.wasm` is 13,346,400 bytes (release assets). No copy-free mode: PR #170's `liveMemory`/`fillMemory` is not in source; #284 is open. JIT-off viability: issue #400 comment (espetro) measured local workerd with `jit.enabled=false`: 45 MiB guest-memory floor (32-44 MiB refuse), single create/exec 172 ms, 13,567,297-byte snapshot (2,331,407 deflate), restore exact, but 3.1x slower (shell) and 12.0x slower (SHA-256) than Node+JIT; runtime `WebAssembly.Module` fails "Wasm code generation disallowed by embedder", static wasm works. In 128 MB, 13.3 MB wasm + 64 MiB guest + 64 MiB copy exceeds budget; PR #170: copies "do not fit next to the guest in 128 MB."

**Open issues.** #511 (open, Dec 28, on 0.3.0-261211): appended file ends in zero bytes/cut at 4096 without sync (data loss). #369: Export crashes host browser, insufficient memory. #440: WebKit 10x slowdown after ~14,500 JIT modules (memory retained). #284: stream snapshot encode/decode. #400: serverless lifetime. #398: snapshot-aware host services. #211: Safari tab crashes, works with `?jit=0`. #404: COW disk branches.

**Activity.** 55 contributors (`/contributors`): pi0 310, pi0x 91, mering 22, mizchi 16, quake 14. 546 commits since repo creation 2026-11-12; 267 in Dec 1-31 (~8.6/day). 23 SDK releases Nov 15–Dec 11, median gap 19.3 h; none since. 8,147 stars, 660 forks. SDK API stability: not declared. Package is `0.3.0`; no semver/stability promise found; `docs/1.sdk/15.worker.md:21` "Worker mode is experimental."; `.agents/js.md:1259`: `posix_v0`/`linux_v0` "`v0` may still change".

**Patches ky would still need on 0.3.0:** only the `Atomics.waitAsync` workaround (disable/ignore short wait on workerd). Not needed: the leak patch (superseded by f06079e) and custom swap kernel build (stock config + SDK zram/zswap). Upstream also lacks workerd-specific clock/yield/lifetime handling.

## 3. What would block ky, worst first

1. **Serverless lifetime**: "Linux under unkernel also stops making progress once the request that last woke it has finished" (computerplease `src/program-disk.ts:17-19`); confirmed by #400. DO request boundaries freeze a guest.
2. **Snapshot memory copies**: no copy-free snapshot/restore in 0.3.0 (#170 closed, #284/#400 open); a 64 MiB guest + 13 MB wasm won't fit 128 MB.
3. **workerd `Atomics.waitAsync` hang**: permanent guest stall; only a host monkeypatch fixes it.
4. **No runtime wasm codegen** → JIT off, 3–12x slower; `jit:true` logs a failed compile per hot block (`js/core/jit.ts:507`).
5. **Pre-1.0 churn and open data-loss #511** on the exact latest release.

## 4. Open questions

- Can a DO hold a request open long enough, and does `ctx.waitUntil` suffice, given #400's bounded keepalive?
- Would upstream accept #170's workerd fixes, or should ky vendor a patch?
- Can a 45–48 MiB guest plus 13 MB wasm fit 128 MB once snapshots are streamed?
- Does DO/Workers allow JSPI `WebAssembly.Suspending` and static wasm import like local workerd in #400? (unverified)
