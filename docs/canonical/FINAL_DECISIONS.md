# Final decisions — Spine Platform and Workspace

**Status:** Consolidated decision reference. The register is the authority; this page is the readable index.
**Date:** 13 December 2026
**Authority:** [`config/architecture/decision-register.json`](../../config/architecture/decision-register.json), ADRs under [`docs/canonical/adr/`](../canonical/adr/README.md), and [`docs/planning/MASTER_PLAN.md`](../planning/MASTER_PLAN.md).

An accepted decision is binding. A superseded decision keeps its history and a pointer. Changing an accepted decision requires a new ADR, a register entry and a `supersededBy` link. This page does not create decisions.

---

## 1. Register state

20 entries: 19 accepted, 1 superseded. Five carry an implementation status and pending evidence.

### Accepted — product and governance

| ID | Decision |
|---|---|
| `unified-operations-app` | One canonical operations application; Workbench and Customer Zero are Platform surfaces |
| `base-spine-schema-first` | Organization Base Spine Schema precedes connector onboarding |
| `ai-extraction-and-mapping` | AI performs standard extraction and semantic mapping |
| `host-first-capability-reuse` | Existing host capabilities take precedence over new connectors |
| `cross-host-capability-federation` | Connected capabilities federate across AI hosts without credential transfer |
| `four-hard-walls` | The Four Hard Walls are enforced by architecture |
| `governed-execution-chain` | Execution follows plan, approval, readback and reconciliation |
| `multimodal-spine-fabric` | Spine Fabric is multimodal infrastructure, not only SQL |
| `memory-layer-separation` | User, work and organization memory remain separated |
| `service-management-control-plane` | Service Management exposes declarations and observations honestly |
| `model-delegation-and-agent-runtime` | models.dev delegation requires real routes and scoped evidence |
| `kimi-host-connector` | Kimi is a host environment and host connector |
| `product-and-platform-repository-boundary` | Product and platform boundaries remain explicit |
| `evidence-before-production-claims` | Source verification never becomes production evidence |

### Accepted — runtime and topology

| ID | Decision | Implementation | Pending evidence |
|---|---|---|---|
| `cloudflare-first-runtime` | Cloudflare is the primary target runtime for Platform and services | `in_progress` | Workers bindings, health and trace IDs per service; Workers adapters for mcp-connector, execution, marketplace, payment-gateway, mcp-pool, one-auth, spine-fabric; observed deployment |
| `traceable-worker-deploys` | Worker deploys run locally from pushed commits through `tools/deploy-worker.mjs`, and every version records its commit ([ADR-2026-12-18-04](adr/ADR-2026-12-18-04-traceable-in-place-worker-deploys.md)) | `in_progress` | First Worker deployed and read back with its commit tag; scoped Cloudflare token for the operator; wave release records committed |
| `in-place-worker-names` | Workers are redeployed in place under their live names; hostnames, Durable Object data and secrets stay put | `in_progress` | Wave 0 config fixes; target configs for the seven predecessor-only Workers; each redeploy read back under its live name |
| `three-application-topology` | Marketing, Platform and Docs are the three applications; Workbench is portable | `verified` | Docs and Workbench host deployments observed |
| `data-plane-split` | Neon PostgreSQL is the fortress database; Cloudflare owns operational state | `declared` | Postgres baseline reviewed against MySQL; MySQL marked frozen; Neon migration validated at an exact commit |
| `continuity-bridge-runtime` | The Continuity Bridge is the Connect & Sync runtime between the MCP edges | `in_progress` | Recovered assets verified as one runtime; inbound, outbound and memory loops observed; end-to-end acceptance recorded |

### Superseded

| ID | Decision | Superseded by |
|---|---|---|
| `hybrid-runtime-allocation` | Google Cloud execution and Cloudflare edge remain separate planes | `cloudflare-first-runtime` |
| `github-release-authority` | GitHub Actions was the sole deployment authority | `traceable-worker-deploys` |

---

## 2. Founder directions not yet in the register

These were stated on 13 December 2026 and are reflected in the master plan and architecture reference. Each needs a register entry and, where it changes an accepted decision, an ADR.

| Direction | Effect | Status |
|---|---|---|
| **Host discovery first** | The entry point is the host environment and the tools already connected to it. Discovery is read-only, copies no credentials, and precedes new connectors and organization forms. Organization setup is pre-filled from what the host already has. Schema alignment and canonical writes follow; discovery itself grants no data authority. | Reflected in architecture §4a, master plan §4, build sequence phase 3 and plan §6; register entry pending |
| **Twin + agent estate** | Twin is the coordinator, accompanied by domain agents (Renewal, ChurnShield, SuccessPilot, DealDesk, TemplateForge) and specialized/platform agents (Schema AI, Connector Audit, Evidence, VaultGuard, DataSentinel, ArchitectIQ, Marketplace Onboarding, triage). Registry caps autonomy; no agent writes truth or executes without the governed chain. | Reflected in architecture §9a, master plan §4 and build sequence phase 7; register entry pending (`model-delegation-and-agent-runtime` covers routing) |
| **Four repositories, one Platform** | `spineworkspace-live-1` (Platform), `spineworkspace-live` (source/reference), `spine-marketplace` (catalogue), and a fourth portable Workbench repository | Estate records three; fourth pending creation |
| **Workbench source of record** | The Workbench is recovered only from `Kimi_Agent_Spine Workspace (2)/spineworkspace-live-1/apps/workbench`; `packages/workbench-ui` currently re-exports the Platform variant and must carry the real implementation | Pending recovery |
| **Binding surfaces** | Binding uses API/SDK, Spine Network MCP, MCP registry and tenant pool, connector sync, webhook/pub-sub, batch and workflow — not API alone | Reflected in architecture; register entry pending |
| **Clerk configured to Neon** | Clerk issues the session and organization claims; the Gateway maps them; Neon is the fortress store those identifiers resolve against | Partially covered by `data-plane-split` and ADR-01; claim mapping pending |
| **Docs recovery** | Replace the 13-file Vite scaffold with the source `apps/docs` Next.js application from `spineworkspace-live` | Pending |
| **Recovery rule** | Consolidation may rename a service but may not silently drop a capability; recovery is by capability, behind contracts and tests, with source revision recorded | Reflected in master plan §3; register entry pending |

---

## 3. Open decisions

1. **Forward relational store.** Fabric is adapter-neutral today (MySQL and Postgres). Decide whether the MySQL plane migrates to Neon Postgres or is frozen as a legacy adapter while Postgres becomes the only forward schema. Blocking: all schema-dependent work.
2. **Primary frontend host.** Netlify or Cloudflare Pages for the Workbench build. One is certified; the other runs the same artifact.
3. **Docs recovery.** Replace the scaffold with the source Next.js application; decide versioning and which API/SDK/MCP generations it documents.
4. **Pricing and payments.** Public price canon, plan structure, Razorpay/Stripe split, and which pages change.
5. **Workbench packaging.** Package the local 18-file implementation as `packages/workbench-ui` with a standalone entry; reconcile the 1,361-line platform-embedded variant to one implementation.
6. **Clerk–Neon claim mapping.** Issuer, audience, organization claim, workspace/role mapping and allowed origins for development and production.
7. **Binding stack recovery.** Which source services are recovered, consolidated or retired: `mcp-gateway`, the five provider MCP servers, `connector-sync`, `webhook-ingress`, `workflow`, `signals`, `projection`, `twin-orchestrator`, `one-access`, `capability`, `billing`, `task-management`, `telemetry`.
8. **Fourth repository identity.** Name, owner, default branch and pipeline for the portable Workbench repository.

---

## 4. Build sequence gates

The binding order is in [`docs/planning/BUILD_SEQUENCE.md`](../planning/BUILD_SEQUENCE.md):

```text
Contracts → One Auth / control plane → memory → intelligence → experiences
```

A phase starts only when the previous proof passes. The eleven-phase table, its current status and the proof required at each step are in [master plan §5](../planning/MASTER_PLAN.md).

---

## 5. Evidence still owed

- Postgres baseline review and Neon migration validation at an exact commit.
- Recovered Bridge assets verified as one runtime; each loop observed.
- Cloudflare Workers bindings and deployment observation per service.
- Docs and Workbench host deployments observed.
- Bitbucket repository archived or retired.
- Pricing canon and billing collection evidence.
- Explorer regenerated from `main`, with Docs included and the closed PR #2 inventory removed.
- Workbench implementation recovered from the local source; the shim replaced.

Removing an item from `pendingEvidence` requires evidence, not assertion.
