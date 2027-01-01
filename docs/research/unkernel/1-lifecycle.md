# 1 · VM lifecycle in computerplease (paths relative to its clone)

## 1. Answer

computerplease boots a 64 MiB unkernel guest on the first session, shares it only across that tenant's concurrent sessions, and stops it on last session close or after 15 min idle / 1 h; only the 128 MiB SQLite disk outlives it. A module-level lease serialises the isolate's one kernel slot, reclaims a silent owner after ~4 s, and refuses a busy slot with stderr and SSH exit 75. For a ky `shell` tool (one command per call, persistent disk) the minimal lifecycle is **boot per call and stop in the same request** — disk durable, warm-object boot ~2.5 s; a warm timer adds an alarm, a live driving request, and holds the single slot.

## 2. Findings

**Boot.** `gateway.ts:75-80` caches 304×1 MiB Codex chunks (`program-disk.ts:51-61`) then `ctx.abort`s and re-`get`s the stub: 133 MB of writes bring the isolate to its 128 MB limit (`tenant.ts:384-391`). `VM.open` (`tenant.ts:400-436`): rejects `sessions+opening >= 2` (`:401`); arms `alarm(+60 s)` if none (`:405`); shares `#guest ??= startMachine` (`:406`); spawns `/bin/bash -l` or `-c command` as `user` (`:418-422`); returns `GuestSession`, `waitUntil(child.ended → close)` (`:430`). `startMachine` (`:99-109`): `acquireKernel` → `boot`, `waitUntil(vm.exited.finally(releaseKernel))`. `boot` (`:163-236`): `alpine.bin`; `DataDisk.open` (first time seeds `disk_pages`/`disk_meta`, `data-disk.ts:57-79`) → `base and data disk ready`; `ProgramVolume.prepare` → `program volume ready`; `SwapDisk` (`swap-disk.ts:45-46`); `createKernel` (jit off, 64 MiB, disks disk+program+swap) → `kernel created`; `provision()` (5 s abort: `remount,sync /data`, codex, CA, swap) → `guest provisioned`; failure retries ≤3 (`:229-234`).

**Boot times.** `mark()` logs each phase, but Workers' clock advances only across I/O (`tenant.ts:117-120`). Measured ~2.5 s normally; ~17 s right after the program-cache fill in the same object, then memory reset on next reconnect (`:388-389`); client allows 2 min for first boot (`README.md:51`, `gateway.ts:74`); unkernel `/init` ~70 ms, Alpine prompt 0.3 s on Node (`unkernel/README.md:37-38`).

**Lease** (`tenant.ts:44-97`, module scope, shared by all VMs in the isolate). `acquireKernel`: `liveHead()` drops waiters silent >2 s, oldest wins; ≥4 → "Demo kernel queue full" (`:73`); 8 s deadline, 100 ms poll; granted only as `liveHead()` with `slot` free after `reclaimIfStale()`; owner renews `setInterval(500 ms)` (`:86`). `reclaimIfStale` (`:57-69`): silent >3 s → wait 1 s → recheck unchanged → `slot = undefined`; never calls the old `stop()` (measured: it hung the reclaiming boot). Released on `vm.exited` or boot error (`:94-108`); a bare flag had stuck 25+ min after a reset (`:36-39`).

**Refusal.** `gateway/main.go:141-146`: `start` error → stderr message, exit-status **75** (`scripts/verify-tenants.py:53-59`). Text (`gateway.ts:7-12,116-118`): busy → "The demo is running another machine. Try again after its last session closes."; queue full → "…startup queue is full…"; session limit → "…already has two sessions…"; other → "Unable to start the machine. Reconnect to retry." Admission first (`admission.ts:12-21`: 500 total, 4/IP-hour).

**Ends, and what survives.** Durable: `disk_pages`, `disk_meta` (ext4 upper on `/data`), `program_blocks`. Lost always: guest RAM/processes, swap (`swap-disk.ts:10-14`).
- Last session closes → `#stopIfEmpty` (`tenant.ts:437-453`): `vm.stop()`, `SwapDisk.drop`, `storage.sync()`.
- Idle 15 min / lifetime 60 min: `alarm()` closes sessions (`:471-478`, re-armed +60 s while open); idle counts **last input only** (`:346`); gateway also keeps 1 h / 15 min stdin-idle timers (`gateway.ts:52-56,105`).
- CPU 5 min/invocation (`wrangler.jsonc:13-15`): object reset; promises never settle, `finally` never runs (`tenant.ts:37-39`); lease reclaimed after 4 s; storage as of last completed request.
- Memory >128 MB: gateway retries `open` once on a fresh stub (`gateway.ts:85-94`); "exceeded its memory limit" → `ctx.abort` (`tenant.ts:411-414`); 4th boot hit it before the leak patch (`gateway.ts:87-89`).
- Swap hard cap 300k rows → `vm.stop()` (200k → `swapoff`, `tenant.ts:185-207`).
- Admin DELETE: close sessions, `deleteAlarm`, `deleteAll` (`tenant.ts:454-468`).
- Deploy: RAM/lease gone, SQLite kept (expected, unverified). Disconnect: gateway closes/disposes (`gateway.ts:133-135`; `tenant.ts:369-372`).

**Keeping the DO awake.** The gateway request is held for the SSH connection (`go.run`, `gateway.ts:125-126`) and calls `GuestSession.read/write` (`:103-108`); `read()` awaits output in flight (`tenant.ts:332-343`). `ctx.waitUntil(vm.exited…)` spans the kernel (`:103`); alarm re-arms every 60 s (`:476`). Host commands are self-RPCs in `waitUntil` because "the kernel only makes progress while some live request drives it" (`bridge.ts:5-11,68-74`). A `shell` tool doing boot→exec→stop in one request needs none of this.

**Crash mid-write** (`data-disk.ts:106-139`). Each `write()` is one `transactionSync`; `flush()` a no-op. Each write is an ordered SQLite transaction; the DO output gate holds every reply until durable, so a crash loses only an unacknowledged suffix — "a valid ext4 crash state". Guest page cache dies with RAM. `poll_oneoff` sleeps settling outside a request froze kernels "until the machine is restarted" (`host/wait-async.ts:1-13`); the patch unwinds parked JSPI stacks on `stop()` so wasm memory is collected (`patches/…patch:42-46`).

## 3. What would block ky, worst first

1. **Runtime fragility**: patched `node_modules`, rebuilt swap kernel wasm (source only), JIT off, waitAsync monkeypatch, 5 min CPU / 128 MB resets.
2. **One kernel per isolate**: co-located VMs share the slot; another boot waits ≤8 s then refuses (`tenant.ts:71-92`); a warm VM blocks all others.
3. **Ceilings**: CPU counts against 5 min/invocation; guest is 64 MiB of 128 MB; stopped VMs reclaim cleanly only with the leak patch.
4. **Bootstrap weight**: the 133 MB Codex cache + restart is computerplease-specific.

## 4. Open questions

- Does unkernel 0.3.0 fix waitAsync and the leak? Not checked.
- With one request driving boot→exec→stop, is the lease still needed (a reset slot could persist in a reused isolate), and can the timer go?
- Real Alpine-in-DO boot latency per phase (only ~2.5 s / ~17 s totals exist).
- What deploy/eviction does to a running VM's alarm and swap rows. Unverified.
