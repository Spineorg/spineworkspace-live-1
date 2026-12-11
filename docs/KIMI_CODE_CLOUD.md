# Kimi Code in the Cursor cloud environment

Kimi Code can bind a session to the repository's Cursor Docker environment. File operations and Shell commands execute inside the container; the Kimi CLI, model requests, credentials, and session state remain on the host.

## Build the image with Docker Build Cloud

To avoid heating the Mac, use the cloud builder instead of a local Docker build:

```bash
docker buildx create --driver cloud spineinnovtech/spinebuild
docker buildx build --builder cloud-spineinnovtech-spinebuild .
```

Or run the idempotent script, which creates the builder only when it is missing and does not push to a registry by default:

```bash
bash .cursor/cloud-build.sh
```

Set `SPINE_BUILDX_PUSH=1` only after registry authorization and an explicit publication decision. Cloud Build offloads image construction; it does not provide a persistent runtime, start a container, or activate a Kimi remote environment. Docker CLI and Buildx are unavailable in the current sandbox, so no cloud build was executed or claimed here.

For multi-platform publication, use the manual `buildx-cloud` Bitbucket pipeline. It uses deployment variables for Docker account, cloud-builder name, and access token, builds `linux/amd64` and `linux/arm64`, and pushes only after the manual approval trigger. The default image name is `BITBUCKET_REPO_SLUG`; set `DOCKER_IMAGE_NAME` when a fully qualified registry path is required. No token, builder, image build, or registry push was performed in this sandbox.

## Start the agent container

For local development only, start the Compose profile from the repository root:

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

## Cloud runtime instead of local Docker

When a persistent cloud VM is available, keep its Docker build and runtime off the Mac. Install the executor on that VM and declare an SSH environment instead of using the local Compose profile:

```toml
[environments.cursor-cloud]
type = "ssh"
host = "cursor-cloud-agent"
defaultCwd = "/app"
remoteBin = "/home/node/.kimi-code/bin/kimi"
```

Start it explicitly with `kimi --environment cursor-cloud`. Replace the placeholder host with the approved SSH host and configure host keys through `~/.ssh/config`; do not embed passwords or private keys in the repository. Cursor Cloud Agent sandboxes are suitable for bounded implementation tasks, while a persistent Kimi remote environment requires a reachable target with the executor installed. Do not use `kimi rc` on the Mac unless the Mac is intentionally kept awake and connected.

## Remote control from another device

After starting Kimi Code, `kimi rc` can expose the host session through Kimi's remote-control interface. Remote Control requires a paid membership and a persistent connection between the host and Kimi service. Tasks still execute on the host/container, not on Kimi's servers. If the host sleeps, shuts down, closes the terminal, or loses connectivity, the remote session pauses or disconnects.

Official guides:

- Remote environments: https://www.kimi.com/code/docs/en/kimi-code-cli/guides/remote-environment.html
- Remote Control: https://www.kimi.com/code/docs/en/kimi-code-cli/guides/remote-control.html

## Validation and authority

The Cursor agent profile is isolated from optional `persistent-preview` PostgreSQL, MySQL, and MinIO services. No production persistence is enabled by default. Agent output remains a proposal until it passes the repository's build/test/security checks and a human approves the pull request. A running container is not an active Cursor Cloud Agent, a verified Kimi remote session, or deployment evidence.
