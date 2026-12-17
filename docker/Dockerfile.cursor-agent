# Cursor cloud agent image for SpineWorkspace.
# Source is mounted by the agent runtime; this image only provides the toolchain.
FROM node:22-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends git curl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

# package.json pins packageManager to pnpm@10.4.1
RUN corepack enable && corepack prepare pnpm@10.4.1 --activate

USER node
WORKDIR /workspace

CMD ["bash"]
