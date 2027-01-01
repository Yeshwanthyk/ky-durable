# 2 · Storage in computerplease

## 1. Answer

computerplease has three SQLite disks — persistent 4 KiB-page ext4 data, 64 KiB-chunk scratch swap, cached 1 MiB-chunk read-only Codex — plus the in-memory Alpine base image. The 128 MiB data disk is an app constant, not a platform ceiling (DO limit 10 GB), but `DataDisk.open` rejects a size change on an existing disk, so growing it needs migration or a wipe. Files cross via unkernel 9p host mounts with a custom `Fs`; computerplease wires none up.

Prefix `cp/` = computerplease, `un/` = unkernel.

## 2. Findings

### Data disk (persistent ext4)
- Schema: `disk_meta(id, version, size)` and `disk_pages(page INTEGER PRIMARY KEY, data BLOB NOT NULL CHECK(length(data) = 4096))` (`cp/src/data-disk.ts:59,71`).
- Block size 4096 B (`:3,51`); size 128 MiB (`tenantBytes`, `:23`). Sparse: missing pages read zero (`:83`), zero writes delete the row (`:99-100`), discard deletes a page range (`:114-124`). Seed is only nonzero blocks of a 128 MiB ext4 (`cp/scripts/prepare.py:64-72`), from `empty.seed` or kernel template `unkernel.datadisk` (`data-disk.ts:40-45,67`).
- Reopens as-is; a seed with `meta.size !== tenantBytes` throws: "Future kernel/template versions must open the existing disk without reseeding it" (`:61-64,68-69`).

### Durability
- `/data` is remounted sync (`cp/src/tenant.ts:241`).
- Each `write()` wraps touched pages in `storage.transactionSync` (`data-disk.ts:106-112`). `flush()` skips `storage.sync()`: each write is an ordered SQLite transaction and the DO output gate holds every reply (SSH bytes included) until durable, so a crash loses only an unacknowledged suffix — a valid ext4 crash state (`:128-139`).
- Seed + marker commit together then `await storage.sync()` (`:70-77`). Program fill syncs (`cp/src/program-disk.ts:59`). Swap drops at boot/stop, then syncs (`cp/src/swap-disk.ts:45,51-53`; `tenant.ts:446-449`).

### Program volume (read-only Codex ext2)
- Schema: `program_blocks(digest TEXT PRIMARY KEY, gzip BLOB NOT NULL)` (`program-disk.ts:38`).
- Chunk 1 MiB gzipped (`:7`); "304 gzipped 1 MiB chunks (133 MB) in Static Assets, cached in each tenant's SQLite before Linux starts" (`:14-16`). `prepare.py` formats 336 MiB ext2 and gzips each nonzero 1 MiB block (`prepare.py:75-88`). Each read is one `SELECT` + `gunzipSync`, 4-chunk LRU (`program-disk.ts:67-81`); ro at `/opt/codex` (`tenant.ts:243`).

### Swap
- Schema: `swap_chunks(chunk INTEGER PRIMARY KEY, data BLOB NOT NULL)` (`swap-disk.ts:46`); chunk 16 × 4 KiB = 64 KiB (`:40,43`; `SWAP_CHUNK_PAGES=16`). Not persistent, no flushes (`:13-14,25,27`); 128 MiB (`tenant.ts:136`).
- Caps: `SWAP_ROW_CAP=200000` rows written per boot (~$0.20 at $1/M, `tenant.ts:140-141`). At cap: `swapoff /dev/wdd`; at hardCap `ceil(cap*1.5)` = 300,000: stop VM (`swap-disk.ts:60-64,103`; `tenant.ts:185-207`). Counters reset per boot (`swap-disk.ts:47`); "rowsWritten/rowsRead are what DO SQLite bills" (`:5`).

### Base image
`image/alpine-ssh.erofs` is Alpine + dropbear, bash, `kw-sshd` (`cp/README.md:108-123`); not in repo (`:61`), size unverified. Boot fetches `alpine.bin`, copies the response into a `Uint8Array`, wraps it in read-only `BaseDisk({size: base.length, read: …})`, passes it as `distro` (`tenant.ts:168-171,211`). Root overlays it with `upper=data` (`tenant.ts:240`).

### Rows and cost (CALCULATED)
Cloudflare pricing (https://developers.cloudflare.com/durable-objects/platform/pricing/, fetched 2026-01-01): "First 25 billion / month included + $0.001 / million rows" (reads); "First 50 million / month included + $1.00 / million rows" (writes); "5 GB-month, + $0.20/ GB-month" (stored). Limits (https://developers.cloudflare.com/durable-objects/platform/limits/): "Storage per Durable Object | 10 GB"; "Maximum string, `BLOB` or table row size | 8 MB"; "1 GB = 1,000,000,000 bytes".

Aligned sequential MiB write (1 MiB = 1,048,576 B):

| Device | Chunk | 1 MiB | 10 MiB | 100 MiB | Write $ (1/10/100 MiB) |
|---|---|---|---|---|---|
| Data | 4096 B | 256 rows | 2,560 | 25,600 | $0.000256/$0.00256/$0.0256 |
| Swap | 65536 B | 16 rows | 160 | 1,600 | $0.000016/$0.00016/$0.0016 |

Caveats: partial writes rewrite the row (swap reads then rewrites); overwrites/deletes bill as rows written (footnote 4: "Deletes are counted as rows written"); sync ext4 journal/metadata add rows. Stored: full 128 MiB = 0.1342 GB × $0.20 ≈ $0.0268/month; Codex 133 MB ≈ $0.0266/month per tenant, ~304 rows on fill, 1 row read/MiB (`program-disk.ts:75`).

### Larger disk and file exchange
- Grow: change `tenantBytes`, `prepare.py:66` (loop `128*256` at `:69`), and migrate existing disks. Ceilings: 10 GB per DO, 8 MB row; sparse storage bills only written pages; write rows scale with modified pages, not disk size. Writes past `size` throw (`data-disk.ts:108`).
- Workspace: `new Workspace({storage: this.ctx.storage, ...})` in the Agent DO (`ky/src/server.ts:178-181`), table `vfs_nodes` (`ky/src/backup.ts:312`). R2: binding `FILES` (`ky/wrangler.jsonc:14`), saved sandbox disks (`ky/src/cloud.ts:484-516`).
- Transfer: unkernel mounts are 9p over vsock (`un/docs/1.sdk/7.mounts.md:35`; `un/js/core/mounts.ts`). An `Fs` needs `getattr`, `readdir`, `open`, optional change methods, sync or async (`un/js/core/fs.ts:116-140`), so a workspace-backed `Fs` or R2-backed `FsFile` could mount; "Each guest write reaches the host as it happens", host changes show within 1 s (`docs/1.sdk/7.mounts.md:33-35`). computerplease has only host commands (`tenant.ts:11,214`); mounts need `CONFIG_9P_FS` and `kwbox`, and 9p in the swap kernel is unverified.

## 3. What would block ky, worst first

1. **Async 9p handlers on workerd.** The kernel stops progressing once the request that woke it ends; I/O it waits on must not be owned by a request (`program-disk.ts:18-24`), hence synchronous swap (`swap-disk.ts:21-22`). ky's workspace/R2 `Fs` is async; JSPI/`waitAsync` survival is unverified.
2. **Seed size change/migration** would orphan or reject existing disks.
3. **10 GB per DO and 128 MB isolate memory.** Base EROFS is fully buffered (`tenant.ts:170`); 133 MB fill hits the limit (`tenant.ts:384-390`).
4. **Sync ext4 row amplification** and swap row caps.

## 4. Open questions

- Size of `alpine-ssh.erofs`, and whether it fits with ky's workspace/chat memory in one DO.
- Do the swap kernel's 9p and async `Fs` handlers work under the waitAsync patch?
- Share the Agent DO's SQLite, or a separate DO with an RPC mount?
