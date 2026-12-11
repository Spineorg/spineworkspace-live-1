# @spineworkspace/contracts

Frozen platform and integration contracts for SpineWorkspace: surfaces, projections, commands, events, capabilities,
availability, errors, runtime status, the tenant MCP pool and infrastructure descriptors.

```bash
npm install @spineworkspace/contracts
```

```ts
import { readBuildMarker } from "@spineworkspace/contracts";
import { iwSpineNetworkSurface, type SurfaceRuntime } from "@spineworkspace/contracts/surfaces";
```

Each subpath is a separate entry point (`/surfaces`, `/projections`, `/commands`, `/events`, `/capabilities`,
`/availability`, `/errors`, `/runtime-status`, `/tenant-mcp-pool`, `/infrastructure`). Contracts describe what the
SpineWorkspace Gateway accepts and returns; they never grant access. Authorization is always decided by the Gateway.
