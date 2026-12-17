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
    BILLING_PERSISTENCE=memory \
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
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY . .
RUN npm install -g @moonshot-ai/kimi-code@2.10.1

RUN corepack enable \
    && npx --yes pnpm@9.15.9 install --ignore-scripts \
    && npx --yes pnpm@9.15.9 build \
    && npx --yes playwright@1.58.2 install --with-deps chromium

RUN chown -R node:node /app
USER node
EXPOSE 3000
CMD ["npx", "--yes", "pnpm@9.15.9", "--filter", "@spineworkspace/platform", "dev"]
