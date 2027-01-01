# 7 · KY FIT: a small `shell` tool in ky

## 1. Answer

A DO-backed `shell` needs no `cli/deploy/` change: a class, binding and migration in `wrangler.jsonc` ride every owner's release. It cannot replace the cloud container: prompt, routing, specialist profiles and backup put shells, builds and repos in `/workspace` and the 4 GiB sandbox. Demand is thin—one deferred note; no feature row, future item or eval asks.

## 2. Findings

**`exec`: defined, permissioned, limited, files**
- `EXEC_DESCRIPTION` (src/workspace.ts:25): "There is no shell, npm or package install: the only imports are these two, plus relative imports of .js files"—`node:fs/promises` and `ws:git` (clone/status/diff/log, HTTPS, inside `/workspace`; src/workspace.ts:27-56). One backend `"javascript"` (src/workspace.ts:113-123); `exec` replay is unsafe (src/workspace.ts:135).
- Installed for every conversation in `"playground"`; `read.maxBytes` = 24 KiB (src/server.ts:567, 572-585; src/guardrails.ts:58). No approval: guardrails block the 5th identical call and spill >16,500 chars to `/workspace/.tool-results` (src/guardrails.ts:43-73); `exec` output is spilled (src/workspace.ts:95-97). Webhook chats ask approval (src/inbound/tools.ts:165); check-ins allow only `executor_skills`, `executor_execute`, `browse` (src/automations/contract.ts:28, src/automations/tool.ts:267); specialist `tools` overrides affect Executor policy only (src/server.ts:400).
- Backend: `WorkerJavaScriptBackend` on `env.LOADER`, root `/workspace`, read-write, `allowGitNetwork: true` (src/server.ts:178-190); no network except host git.
- Workspace runs on `this.ctx.storage`, so `/workspace` is PiAgent SQLite `vfs_*`, backed up/restored (src/backup.ts:248, 312, 402), shared with read/write/edit, spills, `site` and browse teach (src/sites/wiring.ts:12, src/browse/contract.ts:202).

**`exec` vs `machine` today** — prose choice, no code routing. Preamble: "Quick things you do yourself... exec runs JavaScript modules with git but no network" (src/avatars/contract.ts:177); scripts, builds, tests and repo work go to sandboxes (src/avatars/contract.ts:195-197). Machine tool: "Run tasks on machines, each as a Claude Code or Codex session with a shell, git, files, scripts and installed tools. Use it... for what the cloud tools cannot do: running scripts, builds or tests, work on a repo" (src/machines/tool.ts:379); "A sandbox... wakes for a task in a minute or two" (src/machines/tool.ts:372).

**Cloud wake to first output**: not found as a recorded measurement. Claims/bounds: "in a minute or two" (src/machines/tool.ts:31, 220); "Cloudflare says 1-3 s for the container... Ours today is mostly the image pull plus the R2 restore, about 'a minute or two' as the agent tells the user" (docs/multi-sandbox.md:82); start timeout 3 min (src/cloud.ts:73); live test allows 5 min (test/live-cloud.ts:60, 177); src/cloud.ts:560 logs `listening after …ms, restored after …ms`, no recorded output; fake local host: 698 ms online, 1033 ms done (docs/machine-invariants.md:255).

**Specialists: sandboxes and tool rules**
- One gets its own sandbox, asleep, never default (src/skills/profiles.ts:205; `open`→src/server.ts:205; cap 8, src/runners/contract.ts:7). ky excludes specialist homes (src/skills/profiles.ts:107); a specialist gets its home plus granted Macs (src/skills/profiles.ts:138), enforced by `mayUse` (src/machines/tool.ts:96, 276). Specialists share ky's tools; hooks block memory writes, all tools in discussions, and `subagent` except `ask` (src/skills/specialists.ts:514). Subagents remove `[soul, specialists.manage, ui, chats, site]` (src/skills/wiring.ts:352), so playground shell is inherited.

**New DO class / binding / migration to an owner's deploy**
1. Add binding + next migration (`v4`, `new_sqlite_classes`) in wrangler.jsonc:32-64; export the class from src/server.ts (70-74); run `pnpm types`.
2. `pnpm compile` reads generic wrangler.jsonc (cli/compile.ts:25) and embeds it in `release.json` (cli/compile.ts:60). The owner overlay sets only `account_id`, `name`, `vars`, `vpc_services`, `send_email` (cli/config.ts:46, 86); deploy merges release config + overlay (cli/config.ts:141, cli/commands.ts:60).
3. Deployer whitelists `durable_objects` and `migrations` (cli/deploy/deployer.ts:50, 65), maps bindings to `durable_object_namespace` (:323), applies pending migrations after the applied tag (:278), carries them in `putScript` (:659); `ky doctor` requires `applied === latest` (:781). No deployer edit for a plain DO; mirror it in src/tests/wrangler.jsonc.

**Can't do without waking the container; demand**
- Shell commands/scripts, builds, tests, installs: "no shell, npm or package install" (src/workspace.ts:25); cloud exec "is JS-only with no network" (docs/setup-plan.md:91); deferred: "A Sandbox shell for the workspace. Shell work goes to `cloud` instead." (docs/setup-plan.md:782). Git beyond clone/status/diff/log, Python/ffmpeg/pandoc, pipelines: inferred, not documented.
- Demand: FEATURES has only `workspace-exec` (FEATURES.md:164); FUTURE asks node tools/pi extensions, not a shell (FUTURE.md:22); `test/eval/` has only proactivity. Self-edits require a machine task (src/avatars/contract.ts:211).

**Minimal `shell` tool: files in order**
1. `package.json`/lockfile if adding unkernel; `wrangler.jsonc` (binding + v4 migration); `src/server.ts` (export DO, install); `env.d.ts`.
2. New `src/shell/` (`contract.ts`, `wiring.ts`, DO/tool) or additions to `src/workspace.ts`; routing prose in `src/avatars/contract.ts` and `src/machines/tool.ts`; restrictions in `src/skills/profiles.ts`/`specialists.ts`.
3. `src/backup.ts` (new DO storage is not backed up); `src/tables.ts` if new tables.
4. Tests/docs: `src/tests/wrangler.jsonc`, `src/tests/features.test.ts` + `FEATURES.md` row, `test/invariants/contracts.test.ts`, `test/invariants/boundaries.test.ts`, `test/invariants/deploy.test.ts`, `gate-baseline.json` (`pnpm gate --record`).

Checks: `pnpm check`, `pnpm test`, `pnpm test:node`, `pnpm gate` (test/gate.ts:1); zero-lint zones, contracts and boundaries invariants apply (test/invariants/lint-zones.test.ts).

## 3. What would block ky, worst first

1. **Persistence split.** `/workspace` lives in PiAgent SQLite and is backed up; a new DO's disk is not (src/backup.ts:248; `computer_execution_runtime` discarded, src/backup.ts:62). Shell files need sync or backup support.
2. **Isolation bypass.** Playground tools install everywhere; subagents/specialists inherit them while scoping covers only `machine`/`mayUse`. An unscoped shell bypasses that.
3. **Overlap.** Prompt/machine description send scripts/builds/tests/repo work to the sandbox; a third code surface needs rules and measured latency.
4. **Migrations are permanent.** Every owner deploy applies the new tag; tags cannot be edited, `ky doctor` requires latest, tests must match.
5. **Ceiling.** Without network/installed tools it cannot match Claude Code/Codex, pnpm/bun/git/gh, 4 GiB disk (docs/setup-plan.md:645).

## 4. Open questions

- Does it share `/workspace` or own a disk; is it backed up?
- What binaries/network does unkernel give on ky's plan; does it need Workers Paid?
- Should subagents, specialists, check-ins, peers and guarded chats see `shell`?
- What is real wake-to-first-output? Only src/cloud.ts:560 logs it; no recording.
- Is one deferred note enough demand for a fourth DO class?
