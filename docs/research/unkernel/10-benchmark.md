# unkernel 0.3.0-261211-8c60aa6 benchmark (JIT off = Cloudflare Workers mode)

**Answer in 3 sentences.** Everyday light commands are comfortable with the JIT off (boot 0.11 s, `python3 -c 'print(1)'` 0.17 s, grep over 8 MB 1.58 s, `git clone --depth 1` 0.61–1.89 s), installs and gzip are tolerable (3–6 s), and CPU-heavy 5 MB work is unusable or borderline: Python CSV 14.06 s, `jq` grouping 21.26 s at 64 MiB and 16.51 s at 128 MiB, `pip install requests` 20.45 s plus 46–60 s for the venv. With the JIT on the same commands are 1.5–4.3x faster (CSV 3.30 s, gzip 1.17 s, jq 7.27 s at 128 MiB), still 25–45x slower than native. 64 MiB is too small for `pip` (OOM-killed) and marginal for `jq` (OOM-killed with python3/git installed; with only jq it survives at 50.8 MiB used plus 49.1 of 53.2 MiB swap).

## Setup and evidence

- Host: macOS 26.6 arm64, Node v24.24.0, unkernel `0.3.0-261211-8c60aa6` in `bench/`. Host load 5.65–20.33 during runs (per task in `results.json`); another job ran.
- Guest: Alpine 3.24.4 erofs (4,046,848 B), `memoryMiB: 64`, `zswap: true` on a persistent data disk (`/data/swapfile`, 53244 kB), `directBackend()`, 1 CPU, `jit: false`/`true`.
- JIT switch: `createKernel({ jit: false })` (docs `16.options.md:20`; CLI `--no-jit`). `vm.stats().jit` off: `{"enabled":false,"requested":true,"compiled":0}`; on: `{"enabled":true,"compiled":1423}` (CSV), `331` (print), `56` (gzip), `1006`/`3505` (jq 128/64), `10` (boot); ratios: gzip 2.6x, CSV 4.3x, jq 2.2–2.3x, print 1.5x.
- Method: host `performance.now()` around `vm.exec()`; setup and boot excluded unless noted. 1 discarded + 5 measured runs for boot, print, CSV, jq, gzip, grep; 3 fresh-disk runs for apk/clone/pip. Inputs: `data.csv` 5,242,883 B/118,984 rows (output `5950852941 20`), `data.json` 5,242,764 B/61,286 objects; grep on the 8,052 KiB `psf/requests` shallow clone (`grep -r -i license`, 52 matches). Native: Python 3.15.2, jq-1.8.1, Apple gzip 479.
- Errors: 64 MiB `python3 -m venv` failed after 30007.6 ms: `Error: Command '['/home/user/venv/bin/python3', '-m', 'ensurepip', '--upgrade', '--default-pip']' returned non-zero exit status 1.` (kernel `Out of memory: Killed process 132 (python3)`); fallback `venv --without-pip` + `pip --python ... install requests` exited 247 after 19582.3 ms (`Killed process 141 (python)`). In the probe VM with python3+py3-pip+git, `jq` was `signal=9` after 7444 ms (`Killed process 155 (jq)`; `Free swap = 0kB`).

## Results (seconds; median, all runs in parentheses)

| Command | JIT off median | JIT on median | Native | Notes |
|---|---|---|---|---|
| 1. boot + `true` | 0.105 (106.1,105.1,105.1,103.3,104.1 ms) | 0.105 (109.8,109.1,105.3,104.3,102.4 ms) | — | createKernel→exec done; discard 0.377 s off; fresh disk |
| 2a. `apk add python3` | 5.941 (5940.9,4739,5997.2 ms) | — | — | 3 fresh-disk runs; 3.14.11 |
| 2b. `apk add jq git` | 3.743 (3702.7,3950,3743.3 ms) | — | — | 3 fresh-disk runs |
| 3. `python3 -c 'print(1)'` | 0.170 (182.1,184.3,167.7,169.6,164.0 ms) | 0.115 (134.2,121.5,114.6,112.1,112.9 ms) | — | |
| 4. Python CSV group/sum 5 MB | 14.064 (14064,17017.9,24170.4,11274.3,11398.9 ms) | 3.303 (3197.7,3322.4,3388.5,3206.2,3303.3 ms) | 0.113 (113.1,114.6,113.4,112.7,114.2 ms) | high variance (swap/host load) |
| 5. `jq` group/sum 5 MB, 64 MiB | 21.257 (24970.5,20099.5,23962.5,18393.2,21256.8 ms) | 9.699 (9698.9,9666.6,9847.6,9253.9,10371.6 ms) | 0.161 (157,161.7,161,156.8,161.2 ms) | only jq installed; OOM-killed with python3+git+py3-pip present |
| 5b. `jq` at 128 MiB (retry) | 16.509 (17125.1,16571.4,16278.8,16508.5,16469.9 ms) | 7.267 (7182.4,7277.7,7417.7,7266.8,7249.6 ms) | same 0.161 | no OOM |
| 6a. `git clone --depth 1` Hello-World | 0.607 (607.1,640.2,562.6 ms) | — | — | 3 fresh disks; network |
| 6b. `git clone --depth 1` psf/requests | 1.886 (1799.7,1886,1947.1 ms) | — | — | 3 fresh disks; 8.05 MB clone |
| 7. `grep -r -i license` over clone | 1.579 (1545.8,1701.8,1638.6,1566.4,1578.9 ms) | — | — | BusyBox grep 1.37.0 |
| 8. `gzip -c` 5 MB CSV | 2.985 (2985.3,3011.4,2981.9,2993.6,2964.8 ms) | 1.167 (1287.8,1154,1157.3,1198.6,1167.3 ms) | 0.150 (147.8,151,149.9,149.5,149.6 ms) | BusyBox gzip |
| 9. `pip install requests` in venv, 128 MiB (retry) | 20.453 (20682.7,20452.6,19913.8 ms) | — | — | 3 fresh disks; venv creation also took 47.6,46.0,60.3 s; at 64 MiB OOM-killed |

Peak guest memory (JIT off, 64 MiB, sampled `MemTotal - min(MemAvailable)`): 3 python print 16.2 MiB (process maxrss 6,296 kB); 4 CSV 17.4 MiB; 5 jq 50.8 MiB with max swap used 49,072 of 53,244 kB (MemAvailable 1,312 kB); 6 git clone 18.7 MiB. OOM at 64 MiB: `pip` (above) and `jq` with extra packages; both pass at 128 MiB. No OOM in other formal runs.

## Comfort for an agent tool call

- **Comfortable (<2 s, JIT off):** boot 0.105 s; print 0.170 s; clone Hello-World 0.607 s; clone requests 1.886 s; grep 1.579 s.
- **Tolerable (2–15 s, JIT off):** gzip 2.985 s; `apk add jq git` 3.743 s; `apk add python3` 5.941 s; Python CSV 14.064 s median (runs 11.3–24.2 s cross into unusable).
- **Unusable (>15 s, JIT off):** `jq` 16.509 s at 128 MiB (21.257 s at 64); `pip install requests` 20.453 s + 46–60 s venv creation (66–80 s total); 64 MiB `pip` and jq-under-pressure OOM.

## Rerun

```sh
cd bench
./node_modules/node/bin/node prepare.mjs
./node_modules/node/bin/node gen-data.mjs
./node_modules/node/bin/node native.mjs
for t in boot py-print csv jq-64 jq-128 gzip; do ./node_modules/node/bin/node runner.mjs $t both; done
for t in apk-python3 apk-jq-git clone-hello clone-repo grep; do ./node_modules/node/bin/node runner.mjs $t off; done
./node_modules/node/bin/node runner.mjs pip-64 off
./node_modules/node/bin/node runner.mjs pip-128 off
./node_modules/node/bin/node runner.mjs peak
./node_modules/node/bin/node finalize.mjs
```

Raw results: `results.json` (runs, JIT stats, loads, OOM); scripts: `runner.mjs`, `native.mjs`, `finalize.mjs`, `gen-data.mjs`, `prepare.mjs`. No benchmark processes remain.
