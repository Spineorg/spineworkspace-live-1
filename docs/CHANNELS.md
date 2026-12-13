# Channels — building the platform bottom to top

The combined codebase is organized along the **IntegrateWise Continuity Bridge — Platform Architecture v1.0**. Each layer of that architecture belongs to one **channel**. Channels are stacked from the foundation (contracts and data) to the surfaces.

[`docs/LINEUP.md`](LINEUP.md) lines up, channel by channel, what was built on Dec 11, what is still only in `spineworkspace-live`, and the next work queue.

**The rule:** a package may depend only on packages in its own channel or a lower one. No layer reaches up into a layer that sits on top of it, and no package reaches into another package's `src` by relative path.

- `config/channels.json` assigns every workspace package to a channel.
- `tools/check-channels.mjs` checks declared `@spineworkspace/*` dependencies and relative imports across package folders. It runs at the end of `pnpm test`, in both GitHub Actions and Bitbucket Pipelines.
  - It fails on any **new** upward dependency or unassigned package.
  - Existing upward dependencies are recorded in `knownViolations`, and that list may only shrink.
- `pnpm channels` prints the current upward dependencies, grouped by channel.

## The stack, bottom to top

| # | Channel | Architecture layers | Packages (lines of code) | State |
|---|---|---|---|---|
| 1 | Contracts and types | 16 Endpoint Registry, shared contracts | `types` 21.8k, `contracts` 13.8k, `context-contracts` 6.7k, `projection-contracts` 3.4k, `config-fabric` 3.2k, `lib` 2.9k, `config` 2.6k, `connector-contracts` 0.9k, `runtime-profiles`, `secrets`, `provider-base`, `observability`, root `contracts/`, `services/shared` | **No upward dependencies.** Contracts live in five places. The Endpoint Registry itself (versioned API catalog) is not implemented. |
| 2 | Data and infrastructure | 15 Data & Infrastructure | `database` 3.4k, `spine-fabric` 1.4k, `cloudflare-adapters` 0.5k | 3 upward dependencies. Two data stacks: about 100 service files use D1, R2, KV and Vectorize directly instead of through `cloudflare-adapters`, while the product app uses MySQL/PostgreSQL through `packages/database`. There are three migration sets. |
| 3 | Spine schema and continuity engine | 14 Continuity Engine, 6 Adaptive Spine | `spine-schema` 45.2k, `pipeline` 36.4k, `normalizer` ×2, `services/spine-fabric` | 5 upward dependencies, all from `pipeline`. There are two normalizers. Promotion and confidence exist; Schema AI and memory decay are thin. |
| 4 | Shared memory and context assembly | 8 Shared Memory, 7 Context Assembly | `knowledge` 24.3k, `continuity` 4.1k | 2 upward dependencies. |
| 5 | Registries and continuity bridge | 13 Registry Layer, 5 Continuity Bridge | `connectors` 35.3k, `loader` 11.8k, `connector` 7.0k, `omni-router` 2.5k, `accelerators` 1.4k, `mapping-studio` 0.9k, `integrations`, `models.dev`, `connector-utils`, `mcp-pool` | 2 upward dependencies. Connectors live in three places (`integrations`, `connectors`, `services/connector`). Nango is in `loader` and `connector`. `mcp-pool` is a 15-line stub. |
| 6 | Identity and organization | 4 Identity & Organization, 0 Tenant Lifecycle | `session` 0.8k, `one-auth` (16 lines), `tenants` (Tenants Worker, imported in batch 1) | **Nearly empty.** One Auth is a stub, and Clerk appears only in the apps and config. This is the largest structural gap. |
| 7 | Capability engine, runtime and governance | 9 Capability Engine, 11 Capability Runtime, 10 Governance | `intelligence` 29.5k, `capability` 17.0k, `model-gateway` 9.1k, `govern` 5.3k, `hermes` 4.4k, `adk`, `agents`, `execution` (84 lines), `conformance`, `spine-guide` (Python) | 4 upward dependencies. Agent registries exist in three places (`agents`, `intelligence`, `adk`). |
| 8 | Projection | 12 Projection Registry | `workbench-config` 21.2k, `projection-engine` 12.7k, `workbenches` 7.3k | No upward dependencies. |
| 9 | Gateway | 3 Gateway Layer | `mcp-connector` 22.4k, `sdk` 5.5k, `gateway` 1.6k, `payment-gateway`, `marketplace` (stub) | 1 upward dependency. The architecture has one gateway Worker. The code has `services/gateway`, the Platform API in `apps/platform/api`, and `mcp-connector`. |
| 10 | Surfaces | 2 Surface Layer | `apps/platform` 19.0k, `apps/marketing`, `coda-pack`, `apps/workbench` | `apps/platform` uses none of the imported platform packages. It runs on its own API and `packages/database`. **The two halves of the codebase meet only at the top.** |

The customer ecosystem (layer 1) is external. It is reached through the connectors in channel 5.

## Upward dependencies still to remove (18)

| From (channel) | To (channel) | Likely fix |
|---|---|---|
| `cloudflare-adapters` (2) | `model-gateway` (7) | Move the model-runtime port into channel 1 contracts; the adapter implements the port. |
| `database` (2) | `apps/platform` (10) | Move the shared platform contract types out of `apps/platform/contracts` into channel 1. |
| `spine-fabric` (2) | `integrations` (5) | Move the shared fixture/provider types down, or move the import to the Fabric service. |
| `pipeline` (3) | `capability`, `connectors`, `projection-engine`, `gateway`, `loader` | Split `pipeline`: keep the canonical continuity engine in channel 3, and move orchestration that needs higher layers to channel 7. |
| `continuity` (4) | `mcp-connector` (9) | Move the bridge contract the test uses into channel 1 or 4. |
| `knowledge` (4) | `connector-utils` (5) | Move the JSON-admission helper to channel 1 `lib`. |
| `connector`, `loader` (5) | `capability` (7) | Move the authority and approval primitives they use out of `capability` into a channel 1 authority kernel. |
| `tenants` (6) | `workbench-config` (8) | Known and tracked: `src/domain-roles.ts` imports it. Accepted by the founder's lead at the batch 1 import; resolved in Stage 1, when onboarding defines domains and roles. |
| `agents`, `intelligence` (7) | `mcp-connector`, `gateway` (9) | Depend on published contracts, not gateway source. |
| `govern` (7) | `workbench-config` (8) | Move domain-access policy into channel 6 (identity and organization). |
| `mcp-connector` (9) | `coda-pack` (10) | Move the shared tool definitions down; the Coda pack consumes them. |

## Decisions needed before channel 2

1. **Canonical store.** The architecture names D1. The Google Cloud foundation (`infra/gcp`) names Neon PostgreSQL as canonical business truth. Customer Zero and billing run on MySQL/PostgreSQL through `packages/database`. One must be canonical; the others become adapters or caches.
2. **One gateway.** Decide which of `services/gateway` and the Platform API in `apps/platform/api` becomes the single gateway Worker. `mcp-connector` is the MCP endpoint behind it.
3. **Identity.** Decide where Clerk plus One Auth / One Access is implemented. Channel 6 is empty, and every channel above it needs a verified principal.

## Gate for each channel

A channel is done when:

1. Its packages have no upward dependencies (`pnpm channels`).
2. Each responsibility has one owner, so duplicates are merged or retired.
3. Its packages' own test suites run in the root `pnpm test`. Today 33 package suites, mostly the imported platform, are not in the chain, so "green" has so far covered the product half only.
4. `pnpm build` and `pnpm test` pass.

Then work moves up to the next channel.

## Progress

- **Channel 1:** upward dependencies removed. The governance outcome vocabulary now lives in `@spineworkspace/types/governance-outcomes`, and `@spineworkspace/capability` re-exports it. `types` no longer depends on `capability`, and `contracts` no longer imports `capability/src` by relative path.
