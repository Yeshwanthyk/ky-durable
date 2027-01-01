# Spike report: unkernel 0.3.0-261211-8c60aa6 in a Worker + SQLite DO

Local `wrangler dev` only. Node 24.24.0 from `npm i node@24`; wrangler 4.169.0; unkernel 0.3.0-261211-8c60aa6.
All processes started were stopped (`port 18911 free`, no spike processes).

## Pass/fail

| Step | Result | Summary |
| --- | --- | --- |
| A Base shell | PASS | `echo hi; uname -a` ran; code 0 |
| B Alpine | PASS | alpine.erofs SHA-256 matched distros.json; `/etc/os-release` = Alpine 3.24.4 |
| C Persistence | PASS with workaround | write/read survives calls and wrangler restart; host `vm.sync()` alone was flaky (3/5), guest sync workaround 10/10; abrupt stop (`sync:false`) loses appended suffix, matching #511's lost-data report (no zero-fill observed in one trial) |
| D Timing | PASS | 5 cold + 10 repeat client medians 163 ms / 119.5 ms |
| E Two ids at once | PASS | both booted and ran concurrently inside the same isolate (same isolate UUID logged); no lease/serialization in this minimal worker |
| F Built size | PASS | 14831.26 KiB raw / gzip 5395.93 KiB |

## A. Base shell (no distro, `DISTRO=""`)

Started with `--var` omitted (wrangler vars `DISTRO:""`):

```sh
curl -s -X POST http://127.0.0.1:18911/run -H 'content-type: application/json' \
  -d '{"id":"a1","command":"echo hi; uname -a","timeoutMs":30000}'
```

```json
{"stdout":"hi\nLinux unkernel 7.3.8+ #bdb9ff8723eb Tue Dec  8 09:12:39 UTC 2026 aarch64 Linux\n","stderr":"","code":0,"timedOut":false,"bootMs":84,"runMs":270,"totalMs":355}
```

## B. Alpine

Downloaded `alpine.erofs` and `distros.json` from release `v0.3.0-261211-8c60aa6` (`gh release download ... -R pithings/unkernel -p alpine.erofs -p distros.json -D img`). Verified:

```text
distros.json: size 4046848, sha256 562fe5903b78ff621cb06ba89c16a07a62eb951fbbad3a2873975a09541c28bc
shasum -a 256 img/alpine.erofs -> 562fe5903b78ff621cb06ba89c16a07a62eb951fbbad3a2873975a09541c28bc
stat -f "%z" -> 4046848
```

Served via the assets binding (`img/alpine.erofs`). Command (`DISTRO=alpine`):

```sh
python3 probe.py b1 "cat /etc/os-release; id; echo home=\$HOME; mount | grep ' /data '" 30000
```

```json
{"clientMs":285,"response":{"stdout":"NAME=\"Alpine Linux\"\nID=alpine\nVERSION_ID=3.24.4\nPRETTY_NAME=\"Alpine Linux v3.24\"\nHOME_URL=\"https://alpinelinux.org/\"\nBUG_REPORT_URL=\"https://gitlab.alpinelinux.org/alpine/aports/-/issues\"\nuid=0(root) gid=0(root) groups=0(root),1(bin),2(daemon),3(sys),4(adm),6(disk),10(wheel),11(floppy),20(dialout),26(tape),27(video)\nhome=/root\n/dev/wdb on /data type ext4 (rw,noatime,discard,commit=1)\n","stderr":"","code":0,"timedOut":false,"bootMs":78,"runMs":176,"totalMs":256}}
```

## C. Persistence (DO SQLite DataDisk)

DataDisk adapted from `computerplease/src/data-disk.ts` (kernel template, no tenant seed). Write/read/restart on id `pers1`:

```sh
python3 probe.py pers1 "printf 'persisted-line1\n' > /data/persist.txt; wc -c /data/persist.txt" 30000
# stdout "16 /data/persist.txt\n", code 0 (clientMs 119)
python3 probe.py pers1 "cat /data/persist.txt; wc -c /data/persist.txt" 30000
# stdout "persisted-line1\n16 /data/persist.txt\n", code 0 (clientMs 98)
# restart wrangler dev (same command), then:
python3 probe.py pers1 "cat /data/persist.txt; wc -c /data/persist.txt" 30000
# stdout "persisted-line1\n16 /data/persist.txt\n", code 0 (clientMs 207)
```

Workaround needed: calling only `await vm.sync()` before stop persisted 3 of 5 simple writes (ids t1/t4 missing `/data/a.txt`; t2/t3/t5 passed). API now runs guest `sync; sync -f /data 2>/dev/null || true` before stop unless request has `"sync":false`; retest 10/10 passed.

Issue #511 check (append without guest `sync`):
- `issue1`: baseline 100 lines synced -> `2492 /data/log`, sha `8550e678...`; verified after reboot.
- Abrupt append 101..400 with `"sync":false`: guest printed `10292 /data/log`, sha `0cc16f30...` (expected full file = 10292 bytes, sha `0cc16f308a812429dae50446917959fcb52025b3e835241b9e8a4d91053f3006`, 0 NULs).
- After reboot: `2492 /data/log`, `0` NUL bytes, sha `8550e678c1848e8c503f951b12333f88f180cdbfc22e0fb1411c4afeff950540` — the 7800-byte appended suffix was lost (rolled back to last sync), not zero-filled or cut mid-line in this trial.
- `issue2` same append with default host sync workaround: after reboot `10292`, `0` NULs, sha `0cc16f30...` — intact.

## D. Timing (`true`)

Uptime before and after: `load averages: 16.48 16.19 15.20` (other benchmark running; up 54 days).

| Set | clientMs each | client median | client max |
| --- | --- | --- | --- |
| 5 cold (new ids) | 162, 165, 163, 163, 155 | 163 | 165 |
| 10 repeat (one id) | 158, 106, 138, 111, 109, 118, 121, 128, 158, 107 | 119.5 | 158 |

API numbers (computed with worker clock, which lags client wall clock):
- Cold: bootMs 39,49,47,48,42 (med 47, max 49); runMs 99,82,87,88,86 (med 87, max 99); totalMs 146,141,145,146,134 (med 145, max 146).
- Repeat: bootMs 45,8,10,9,10,10,8,9,9,8 (med 9, max 45); runMs 92,76,77,81,74,79,87,79,127,67 (med 79, max 127); totalMs 141,89,94,96,90,94,105,114,141,93 (med 95, max 141).

Timeout sanity: `sleep 5` with `timeoutMs:1000` -> clientMs 1125, `timedOut:true`, code null, stderr `kwtty: exec() was aborted; the program got SIGKILL`.

## E. Two ids at once

`conc.py` fires two POSTs simultaneously on new ids. Logged isolate UUID is module-level and identical for all DOs in the local worker (`isolate=fb2ef49f-416a-4703-8493-3c5b0dcf7d16` for e5, e6, e7, e8).
- e5/e6 `echo start; sleep 1; echo end`: both completed, clientMs 1414/1422, bootMs 72/94, code 0, exact output; wall time shows overlap.
- e3/e4 `echo start; sleep 2; echo end`: 2375/2368 ms (earlier run), both code 0.
- e7/e8 `echo hi`: both clientMs 253, code 0.
Two 64 MiB guests booted and ran concurrently in one isolate with no error and no serialization. Whether real Workers enforces additional isolate memory limits (two guests exceed 128 MiB) was not tested.

## F. Built Worker size

```sh
PATH="$PWD/node_modules/.bin:$PATH" wrangler deploy --dry-run --outdir out
```

```text
Read 2 files from the assets directory .../spike/img
Total Upload: 14831.26 KiB / gzip: 5395.93 KiB
--dry-run: exiting now.
```

`out/`: `index.js` 1,840,809 bytes (`gzip -c` = 482,370), `...-unkernel.wasm` 13,346,400 bytes, `index.js.map` 3,079,700. Assets `alpine.erofs` (4,046,848) + `distros.json` (470) are read from `img/`.

## Workarounds

1. Node 24 binary: `npm i node@24` in spike; run wrangler with `PATH="$PWD/node_modules/.bin:$PATH"`.
2. `src/wait-async.ts` guard copied verbatim from computerplease (waitAsync outside request never resolves).
3. `location` shim (`Object.defineProperty(globalThis,"location",...)`) and cfg `define: {"import.meta.url": "\"file:///unkernel/index.js\""}`.
4. Static wasm import `unkernel/unkernel.wasm` + `CompiledWasm` rule (`**/*.wasm`, fallthrough true); `jit:false`, `memoryMiB:64`, `memoryFallbackMiB:[]`.
5. `compatibility_date: "2026-11-01"`, flag `no_handle_cross_request_promise_resolution`, `limits.cpu_ms: 300000`, SQLite DO migration `new_sqlite_classes:["VM"]`.
6. Persistence: guest `sync; sync -f /data` before `vm.sync()`/`vm.stop()` (host `vm.sync()` alone flaky). Optional `"sync":false` in request skips it.
7. Do not call `crypto.randomUUID()` in module global scope in workerd (throws "Disallowed operation called within global scope"); generate it inside a request.
8. Port 8799 was occupied by another Worker; used 18911.
9. `--var DISTRO:alpine` enables Alpine; omit for base shell.

## Restart command

```sh
cd spike
PATH="$PWD/node_modules/.bin:$PATH" WRANGLER_SEND_METRICS=false wrangler dev --port 18911 --ip 127.0.0.1 --var DISTRO:alpine
```

Omit `--var DISTRO:alpine` for the base shell. State lives in `.wrangler/state`. Files: `src/index.ts`, `src/data-disk.ts`, `src/wait-async.ts`, `wrangler.jsonc`, `img/alpine.erofs`, `img/distros.json`, helpers `probe.py`, `conc.py`, logs/outputs in spike/.
