# 8 · Security and licence

**Answer.** Guest root is root only inside the wasm Linux kernel; the real boundary is the WebAssembly sandbox plus the host commands and network backend the embedder wires, not any JS check. In computerplease the guest can run the host command `agent` in the DO (its SQLite and `env.AI`) and reach open internet via the host's sockets/fetch. Kernel wasm, kwemu and base initramfs are GPL, so ky must not ship them in its release binary without GPL obligations; fetching from npm at deploy time keeps ky out of that distribution.

*Engineering reading, not legal advice.*

## Security findings (evidence)

- **Guest root reaches host only via wasm imports.** Imports are WASI plus unkernel devices (`unkernel/js/core/kernel.ts:9-21`); JIT is off (`computerplease/src/tenant.ts:209-211`), so no guest-generated host code.
- **Host commands bridge guest root into the DO.** unkernel links `/run/kw/bin/NAME` to `kwbox`; a guest process connects to vsock 1020 and the handler runs on the host (`unkernel/js/core/commands.ts:1-35`). `CommandTable` has no uid/auth gate; `checkCommandName` checks only the name (`commands.ts:125-128`). computerplease registers `agent` (`computerplease/src/host/index.ts:5-8`). Handlers get `{ vm, storage, env }` (`src/host/bridge.ts:19-23, 43-45`); `GuestAgent` uses `host.storage.sql` and `host.env.AI` (`src/host/agent.ts:58-63, 155`), so guest root can drive AI billing and write to the DO SQLite holding disk/swap.
- **The DO env holds secrets.** `Env` has `GATEWAY_HOST_KEY`, `MITM_CA_KEY`, `ADMIN_TOKEN` (`computerplease/src/index.ts:10-16`) and passes `env` whole into `HostTools` (`src/host/bridge.ts:44-45`); gateway/leaf-cert read them today (`src/gateway.ts:43`), but any host command has access.
- **Network is host-attributed and open by default.** `GuestNetwork(env.MITM_CA_KEY)` feeds `createKernel` (`src/tenant.ts:213`); the guest trusts its CA (`src/tenant.ts:288-294`), TLS terminates in Worker JS, and `fetch()` bridges Cloudflare destinations (`src/network.ts:60-165`). Only ports 80/443, 16 connections and reserved IPv4 ranges are blocked (`src/network.ts:45-53,148-163`) — JS checks.
- **Disks/swap live in the same DO SQLite.** `DataDisk` uses parameterized SQL on fixed `disk_pages`/`disk_meta` (`src/data-disk.ts:63-131`); swap uses rows there too (`src/tenant.ts:131-146`). Ky must use a separate DO class from `PiAgent`, or guest disk/swap sits beside conversations and tasks.
- **Other objects in an isolate.** Cloudflare may co-locate VM objects in one JS isolate; the one-kernel lease is "capacity metadata", not isolation (`src/tenant.ts:33-46`). Wasm memory is separate, but isolate globals (`slot`) and resets are shared (`tenant.ts:406-415`).
- **How ky keeps secrets today.** Vault is a separate DO (`src/vault.ts:14-16,117`). The container gets no GitHub token: git goes through `github.internal`, registered by `CloudMachine` with trusted `props.machine` (`src/github.ts:8-13,159-166`; `src/cloud.ts:28-31,123`). Task tokens and Claude/Codex creds still reach runners (`src/machines/machines.ts:445-453`; `docs/multi-sandbox.md:540-542`); the container gets `KY_RUNNER_TOKEN` (`src/cloud.ts:568-570`). ky's `exec` is narrower: JS in a Dynamic Worker, no network (`src/workspace.ts:25`).

**Rules a ky version needs.** (1) No Vault/GitHub/provider/machine secret in guest env, disk, args or host-command reach. (2) Dedicated DO class with own SQLite/alarm/storage in an env not binding `Vault` or `PiAgent`; ideally a separate Worker so isolates share no JS globals. (3) No host command touching `Vault`; every registered command is callable by guest root, so keep it pure and rate-limited. (4) Egress via a ky proxy like `GithubEgress` (fail-closed on repo/ref, no guest credentials); block private/Cloudflare ranges and non-80/443; never let guest call ky's authenticated routes. (5) Treat guest output as untrusted at host boundaries.

## Licence findings (evidence)

- **unkernel.** `LICENSE` is GPL v2 text (tail: "does not permit incorporating your program into proprietary programs"). `README.md:1150-1156`: project "GPL-2.0-or-later"; "JavaScript SDK and page (`js/`, `graphics/js/`, `web/`, SDK tests) are MIT"; npm package "ships a Linux kernel (GPL-2.0) with a small base system (Alpine's static busybox, GPL-2.0, and unkernel's own tools), so it is `MIT AND GPL-2.0-only`." `package.json`: `"license": "MIT AND GPL-2.0-only"`. `LICENSE-MIT`: MIT, Pooya Parsa. `THIRD-PARTY.md:13-25`: `unkernel.wasm` carries Linux 7.4 GPL-2.0 + BusyBox 1.37.0 GPL-2.0 initramfs; kernel patches GPL-2.0-only (`README.md:1166-1168`); distro images keep packages' licences (`README.md:1162-1164`).
- **Flags.** `docs/1.sdk/0.index.md:9` calls the package "MIT-licensed ... ship it in your product", contradicting README/package.json. README's `GPL-2.0-or-later` conflicts with package.json's `GPL-2.0-only`. kwemu is GPL-2.0-or-later (`src/libkwemu.zig:1`), compiled into the kernel wasm.
- **computerplease.** Own code MIT (`LICENSE`). `README.md:142-150`: "`image/kw-sshd` is GPL-2.0-or-later"; its patches are against unkernel, "dual-licensed MIT AND GPL-2.0-only". `image/alpine-ssh.erofs` is built, not shipped (`README.md:108-123`).
- **ky.** No root `LICENSE`; only `licenses/mit-earendil-pi.txt` (MIT). `docs/release.md:3-5`: each binary "carries the release it deploys: the Worker's modules, the web app, the generic `wrangler.jsonc` and the guide". `cli/release.ts` packs `worker/…`/`assets/…`; `cli/binary.ts` embeds `dist/release.pack`; `release.yml` publishes tarballs. **If ky imported `unkernel.wasm` into the Worker bundle, every binary would redistribute GPL wasm**, requiring source for the GPL parts (Linux 7.4 + `kernel/patches/linux` + config, BusyBox, unkernel GPL code), notices, and arguably the combined work under GPL-2.0. **If `ky deploy` downloads pinned `unkernel` from npm**, ky ships no GPL; npm carries notices/source.

## What would block ky (worst first)

1. GPL wasm in ky's release binary, no ky licence, unclear combined-work status.
2. Ambient secrets: same Worker gives the guest DO env `Vault`; one bug leaks all owner secrets.
3. Guest internet is host-attributed, guarded only by JS; open shell + agent can exfiltrate guest data and burn AI.
4. Guest DoS/isolate reset disrupts co-located objects.
5. Supply chain: computerplease pins 0.2.0 vs npm 0.3.0 and patches unkernel.

## Open questions

- Lawyer: derivative vs aggregate for wasm imported by MIT Worker JS; does deploy-time npm fetch avoid ky distributing it; is only/or-later material; does a public repo with no `LICENSE` satisfy GPL source duties?
- Can the guest DO have a reduced env (no Vault binding) in one Worker, or need a second Worker?
- Does the shell need GitHub, or can it reuse `GithubEgress`? Must ky pin an audited unkernel commit and keep JIT off?
