# Cursor Cloud Agent and Kimi Code workspace image (development previews only).
# The repository is cloned or mounted at /app at runtime; nothing from it is baked in.
# Never add production credentials, database URLs, tokens or payment secrets here.
FROM node:22-bookworm

SHELL ["/bin/bash", "-c"]
ENV DEBIAN_FRONTEND=noninteractive \
    NODE_ENV=development \
    RUNTIME_PROFILE=development \
    GOVERNED_EXECUTION_PREVIEW=1 \
    GOVERNED_EXECUTION_PERSISTENCE=memory \
    ORGANIZATION_MEMORY_PREVIEW=1 \
    ORGANIZATION_MEMORY_PERSISTENCE=memory \
    CUSTOMER_ZERO_PREVIEW=1 \
    MCP_REQUIRE_OAUTH=0 \
    MCP_SAMPLE_DATA=1 \
    BILLING_PREVIEW=1 \
    RUN_CLOUDFLARE_DEPLOY=0 \
    RUN_DEPLOY=0 \
    PORT=3000

RUN apt-get update && apt-get install -y --no-install-recommends \
      bash \
      ca-certificates \
      curl \
      git \
      python3 \
      python3-yaml \
    && rm -rf /var/lib/apt/lists/* \
    && corepack enable

# Browser checks and the pinned Kimi Code executor (installed at /usr/local/bin/kimi).
RUN npx --yes playwright@1.58.2 install --with-deps chromium \
    && npm install -g @moonshot-ai/kimi-code@2.10.0

RUN mkdir -p /app /home/node/.kimi-code && chown -R node:node /app /home/node/.kimi-code
USER node
WORKDIR /app
EXPOSE 3000
