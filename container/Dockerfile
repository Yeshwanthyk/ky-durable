# The cloud machine (src/cloud.ts): `ky runner cloud` with what tasks need, as a personal computer
# would have it. Built for linux/amd64 by .github/actions/cloud-image, from the repo's root, around
# the dist/bin/ky-linux-x64 `pnpm compile linux-x64` left: in a release, the released binary itself.
#
# The layers go from what changes least to most, and the action caches them: a rebuild for a ky
# change makes only the last layer new, so `ky deploy` copies only that one into the account's
# registry (cli/image.ts skips every blob already there). Claude Code and Codex are each one named
# release, checked against its sha256: to move to a newer one, change its version and sha256 together.
FROM node:22-bookworm-slim

ARG CLAUDE_CODE_VERSION=2.1.358
ARG CLAUDE_CODE_SHA256=2da49c7c61ec87f27789f9f2e0cbd40b39a1dffa156f10df74c3e674cd83368a
ARG CODEX_VERSION=0.180.0
ARG CODEX_SHA256=237ce4730665925c4d49d870daf3a26605a24fdc60987abc939c47085ab44571
ARG PNPM_VERSION=10
ARG BUN_VERSION=1.3.13

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl git gnupg openssh-client procps unzip xz-utils \
    && curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg -o /usr/share/keyrings/githubcli-archive-keyring.gpg \
    && echo "deb [arch=amd64 signed-by=/usr/share/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" > /etc/apt/sources.list.d/github-cli.list \
    && apt-get update && apt-get install -y --no-install-recommends gh \
    && rm -rf /var/lib/apt/lists/*

# Tasks run as ky, in its home: what a sleep saves is under it (src/cloud.ts, cli/runner/cloud.ts).
RUN useradd --create-home --home-dir /home/ky --shell /bin/bash ky

# The linux x64 packages npm would pick, without the launchers around them.
RUN curl -fsSL "https://registry.npmjs.org/@anthropic-ai/claude-code-linux-x64/-/claude-code-linux-x64-${CLAUDE_CODE_VERSION}.tgz" -o /tmp/claude.tgz \
    && echo "${CLAUDE_CODE_SHA256}  /tmp/claude.tgz" | sha256sum -c - \
    && tar -xzf /tmp/claude.tgz --no-same-owner --strip-components=1 -C /usr/local/bin package/claude \
    && curl -fsSL "https://registry.npmjs.org/@openai/codex/-/codex-${CODEX_VERSION}-linux-x64.tgz" -o /tmp/codex.tgz \
    && echo "${CODEX_SHA256}  /tmp/codex.tgz" | sha256sum -c - \
    && mkdir /usr/local/lib/codex \
    && tar -xzf /tmp/codex.tgz --no-same-owner --strip-components=3 -C /usr/local/lib/codex package/vendor/x86_64-unknown-linux-musl \
    && ln -s /usr/local/lib/codex/bin/codex /usr/local/bin/codex \
    && rm /tmp/claude.tgz /tmp/codex.tgz

RUN npm install --global --no-audit --no-fund "pnpm@${PNPM_VERSION}" \
    && curl -fsSL https://bun.sh/install | BUN_INSTALL=/usr/local bash -s "bun-v${BUN_VERSION}" \
    && npm cache clean --force

USER ky
WORKDIR /home/ky
ENV HOME=/home/ky
# Claude Code would otherwise fetch newer releases of itself.
ENV DISABLE_AUTOUPDATER=1
EXPOSE 8080
ENTRYPOINT ["ky", "runner", "cloud"]

COPY --chmod=755 dist/bin/ky-linux-x64 /usr/local/bin/ky
