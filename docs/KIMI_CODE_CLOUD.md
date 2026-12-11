# Kimi Code in the Cursor cloud environment

Kimi Code can bind a session to the repository's Cursor Docker environment. File operations and Shell commands execute inside the container; the Kimi CLI, model requests, credentials, and session state remain on the host.

## Start the agent container

From the repository root:

```bash
docker compose -f .cursor/docker-compose.yml --profile agent up -d --build agent
```

This builds the Node.js 22 workspace, installs Playwright Chromium, and installs the pinned Kimi Code executor `@moonshot-ai/kimi-code@2.10.0` at `/usr/local/bin/kimi`. The container remains available as `spineworkspace-cursor-agent` with `/app` mounted read-write for agent work.

Verify the executor before creating a session:

```bash
docker exec spineworkspace-cursor-agent /usr/local/bin/kimi --version
docker exec spineworkspace-cursor-agent npx --yes pnpm@9.15.9 build
docker exec spineworkspace-cursor-agent npx --yes pnpm@9.15.9 test
```

No image build or executor verification has been performed by this configuration alone.

## Start Kimi Code remotely

The project-local `.kimi-code/config.toml` declares `cursor-dev` without making it the default environment. Start it explicitly:

```bash
kimi --environment cursor-dev
```

Use a one-off working directory when needed:

```bash
kimi --environment cursor-dev --environment-cwd /app
```

Subagents inherit the parent's environment. Resuming a session restores its environment and working directory. Do not put API keys, OAuth grants, or production secrets in `.kimi-code/config.toml`, `.cursor/environment.json`, or the image.

## Remote control from another device

After starting Kimi Code, `kimi rc` can expose the host session through Kimi's remote-control interface. Remote Control requires a paid membership and a persistent connection between the host and Kimi service. Tasks still execute on the host/container, not on Kimi's servers. If the host sleeps, shuts down, closes the terminal, or loses connectivity, the remote session pauses or disconnects.

Official guides:

- Remote environments: https://www.kimi.com/code/docs/en/kimi-code-cli/guides/remote-environment.html
- Remote Control: https://www.kimi.com/code/docs/en/kimi-code-cli/guides/remote-control.html

## Validation and authority

The Cursor agent profile is isolated from optional `persistent-preview` PostgreSQL, MySQL, and MinIO services. No production persistence is enabled by default. Agent output remains a proposal until it passes the repository's build/test/security checks and a human approves the pull request. A running container is not an active Cursor Cloud Agent, a verified Kimi remote session, or deployment evidence.
