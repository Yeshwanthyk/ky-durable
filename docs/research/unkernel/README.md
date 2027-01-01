# unkernel for ky: research, 1 January 2027

Question: could ky use [unkernel](https://github.com/pithings/unkernel), Linux compiled to WebAssembly, the way
[computerplease](https://github.com/southpolesteve/computerplease) does, for cheap Linux boxes on Durable Objects?

**Verdict: it works, but don't add it yet.** It could give the chat agent a small, fast shell. It can't replace the
cloud machine, and nothing in the repo shows a need for a shell in between: one deferred note
(`docs/setup-plan.md`), no feature row, future item or eval.

**Revisit when** ky is seen waking the cloud machine for small jobs, such as a short Python script or a `jq` query.
First step then: a throwaway Cloudflare deploy to test memory, with the owner's go.

## Measured

Local Mac under load, unkernel 0.3.0-261211-8c60aa6, JIT off (Workers block it), 64 MiB guest. Nothing ran on Cloudflare.

| Job | Time | Rerun as a check |
|---|---|---|
| Boot, run `true`, stop | ~0.1 s warm | yes |
| `python3 -c 'print(1)'` | 0.17 s | yes |
| `sort` and `uniq`, 100 KB | 0.1 s | one session only |
| `jq` or Python, 100 KB | 0.4–0.6 s | one session only |
| Shallow clone of `psf/requests` | 1.9 s | no |
| `grep -r` over that clone, 8 MB | 1.6 s | no |
| `apk add python3 jq` | 6 s | one session only |
| Python on a 5 MB CSV | 12–14 s | yes |
| `jq` on 5 MB | 21 s | no |
| `pip install requests`, with the venv | 66–80 s, needs a 128 MiB guest | no |

Files written in one call and read after a reboot: 15 of 15 runs intact when the guest flushed to disk before the
stop, 0 of 15 without the flush.

## What building it involves

- Its own Durable Object class, with no secrets inside. Subagents and specialists would inherit the tool unless blocked.
- `/workspace` lives in the chat agent's storage and the shell's disk would be separate: it needs syncing and backup.
- Always flush in the guest before a stop.
- Parts of unkernel are GPL, so shipping them in ky's release brings obligations to check.
- unkernel is young and promises no stable API. Its pull request for running within Workers' 128 MB (#170) was closed unmerged.

## Unknown

Whether guest, kernel and host code fit production's 128 MB per isolate, and how often boxes of one class share an
isolate. This is the biggest technical risk.

## Files

Reports 1 to 8 were each written by a research agent from source. Only the main claims were checked, so check a detail
before relying on it. Sources read: computerplease `05175e1`, unkernel `9734344`.

- [1 Lifecycle](1-lifecycle.md), [2 Storage](2-storage.md), [3 Network](3-network.md), [4 Host commands](4-host-commands.md)
- [5 Upstream](5-upstream.md), [6 Limits and cost](6-limits.md), [7 How it fits ky](7-ky-fit.md), [8 Security and licence](8-security-licence.md)
- [9 Spike](9-spike.md): the working Worker and what it proved.
- [10 Benchmark](10-benchmark.md): method and every run. Its summary says JIT-on is 25–45x slower than native; its own
  gzip row is about 8x.
- [code.tgz](code.tgz): the spike's source, the benchmark scripts and `results.json`, packed so ky's lint and dead-code
  checks skip them. Unpack it outside the repo; the reports' `cd` paths then start at that folder. Run `npm install` in
  each part, and fetch the Alpine image that `spike/img/distros.json` describes into `spike/img/`.
