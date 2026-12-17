# @spineworkspace/gateway-sdk

Typed client helpers and the frozen IW Spine tool contract for the SpineWorkspace
Gateway. Zero runtime dependencies.

For the governed workbench surface (session, Work, Twin, governed execution,
connectors, MCP, continuity) use [`@spineworkspace/sdk`](../sdk) instead. This package
covers the lower-level Gateway reads and the canonical tool descriptors.

## Install

```bash
npm install @spineworkspace/gateway-sdk
```

## Usage

```ts
import {
  getUser,
  getOrganization,
  getUserRole,
  getConnectedApps,
  hydrateEntity360,
  searchMemory,
  addMemory,
  IW_SPINE_TOOL_NAMES,
  IW_SPINE_TOOLS,
} from "@spineworkspace/gateway-sdk";
```

`IW_SPINE_TOOLS` is the canonical, frozen set of 19 public IW Spine tools. Treat the
names in `IW_SPINE_TOOL_NAMES` as a stable contract.

## Build

```bash
pnpm build       # tsup → dist (esm, cjs, d.ts)
pnpm pack:check  # build + npm pack --dry-run
```
