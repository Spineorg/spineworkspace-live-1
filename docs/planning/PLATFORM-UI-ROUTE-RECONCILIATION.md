# Spine Platform UI route reconciliation

Source baseline: the UI was first reviewed against `987e5ec` and applied to GitHub `main` at `e2f1846`. The 46 proposed paths are design references. The current console uses `/#/platform/<id>` and the existing entry routes defined in [`App.tsx`](../../apps/platform/src/App.tsx); the route IDs below are relative to that prefix. A dedicated component, fixture view, or service contract is not deployment evidence.

The checked-in [Replit configuration](../../replit.md) exposes one external port. Marketing is the development entry and proxies to Platform and Workspace; Platform is the production target. The deploy check validates configuration and build-time destinations, not a running deployment. A running Replit project and its deployed route inventory have not been verified. Keep existing paths until that comparison is available.

## Overview

- `/overview` → `overview`: dedicated overview; public Gateway observations are separate from scoped bindings and proposals.
- `/activity` → `readiness`: currently shares the overview component; missing a distinct activity and evidence view.

## Integrate & configure

- `/integrations` → `integrations`: scoped bindings and registry readback. Exact provider consent scopes are not returned by this contract. Mapping Studio remains a separate preview/validation surface.
- `/integrations/runtime` → no dedicated screen. `executions` exposes governed receipts; `services` exposes service inventory. Neither provides a binding-to-deployed-revision and run view.
- `/integrations/connections` → bindings shown in `integrations`; no dedicated Connector Manager for scopes and consent audit.
- `/activation` → `activation`: stored activation plans; frozen review at `approvals`. Plan preparation still starts with a published listing at `mcp-marketplace`.
- `/configuration` → `configuration`: generic sample view. The versioned tenant YAML and diff workflow is unverified.
- `/integrations/routes` → `routes` sample view; `metadata-discovery`, `auto-mapper` and `loop-mapper` use the dedicated Mapping Studio. Mapping preview does not publish a runtime route.

## Network & marketplaces

- `/marketplace/connectors` → `connectors`: sample connector requirements and a separate public Gateway observation.
- `/marketplace/mcp` → `mcp-marketplace`: current published registry also contains publication and activation entry points; an MCP-specific discovery-only catalog is not verified.
- `/network/mcp-pool` → `capabilities` sample view and `bindings` for authenticated per-listing resolution. No dedicated effective-tool inventory has been verified.
- `/network/capabilities` → `capabilities`: generic view shared with the pool concept.
- `/network/hosts` → `hosts`: dedicated host setup preview; delegated consent and discovery are not inferred from listed hosts.
- `/marketplace/skills` → `packages`, `agentic-skills`: sample inventory; no dedicated activation workflow verified.

## Context & memory

- `/context/fabric` → `fabric`: dedicated Profile Toolkit. Receipt details can look for the same approved plan hash in the scoped organization projection’s recent events; this is not a full lineage index.
- `/context/business` → `fabric` and `bundles`: adjacent surfaces; no dedicated Business Context view.
- `/context/entities` → `entity360`: dedicated record inspector; deployment and source coverage unverified.
- `/context/knowledge` → `memory`, `knowledge-mounts`: preview views. The scoped knowledge APIs have separate source/read/delivery contracts.
- `/context/continuity` → `memory`, `triage`, `checkpoints`: previews, with scoped personal and organization toolkit projections in `fabric`.
- `/context/bundles` → `bundles`: dedicated preview.
- `/context/files` → `files`: generic sample view.
- `/context/schemas` → `schema-registry`: dedicated schema and version catalog; no tenant publication implied.
- `/context/pipelines` → `pipelines`: generic view; scoped live ingestion runs and checkpoints unverified.

## Agentic Home

- `/agentic/twin` → `twin`: dedicated Twin surface; role-scoped live conversation, evidence and proposals require deployment proof.
- `/agentic/models` → `models`: generic preview; model delegation contracts are separate.
- `/agentic/agents` → `agents`: combined preview; no dedicated lifecycle manager verified.
- `/agentic/executions` → `agents` and model delegation run details: partial coverage; no separate agent trace screen verified.
- `/agentic/workflows` → `functions`: adjacent sample view; no governed publication canvas verified.
- `/agentic/playground` → `playground`, `evaluations`, `prompts`: generic previews.

## Governance

- `/govern` → `approvals`, `executions`, `audit`: separate existing destinations; no dedicated top-level summary.
- `/govern/approvals` → `approvals`: reads the frozen plan and shows its scope, capability, exact input and expected readback. The plan contract does not enumerate provider permissions.
- `/govern/policies` → `policies`: generic; `access` has a separate preview simulator.
- `/govern/evidence` → `audit`, `evidence`: sample audit views; `executions` reads scoped receipt data.

## Developers

- `/developers/apis` → `api`: sample API playground, no scoped API catalog verified.
- `/developers/sdks` → `sdk-manager`: dedicated SDK and MCP package view; package entries distinguish published and preview contracts.
- `/developers` → `sdk-manager`, `documentation`, `keys` and `webhooks`: no dedicated developer home; credential and webhook views are generic.
- `/developers/code-generator` → no route or audited generator contract for the eight proposed targets. Keep all eight disabled pending validated source contracts, templates and export checks.
- `/developers/docs` → `documentation`: dedicated docs view.

## Operations

- `/operations/observability` → `observability`, `services`: public Gateway and service-specific evidence; unavailable worker observations stay explicit.
- `/operations/logs` → `requests` and `audit`: sample views; scoped runtime log feed unverified.
- `/operations/deployments` → `deployment` sample view; `environment` exposes declared deployment configuration.
- `/operations/usage` → `usage` generic view; `billing` has separate billing contracts. Live meters unverified.

## Administration

- `/organization` → `organization`, `apps`: generic organization view and dedicated application registry UI.
- `/organization/access` → `access`: dedicated role/access preview, separate from server authorization.
- `/admin` → no operator entry in the reviewed router. Tenant administration and service management do not grant cross-tenant access.
- `/organization/billing` → `billing`: dedicated screen with scoped billing routes; live subscription and entitlement parity unverified.

## First workflow evidence

The current REST surfaces are `/api/governed-execution/{bindings,plans,receipts}`, `/api/marketplace-onboarding/{listings,activations,workspace-access}`, `/api/v1/mapping-studio/*`, and `/api/organization-memory/projection`. The approved plan hash connects the approvals and readback flows. The portable Workbench opens this same Platform application at its configured origin; an in-Workspace Platform mount has not been verified. MCP discovery and parity use the separately hosted MCP edge, not the Lovable frontend’s `/mcp` URL.

Live acceptance still requires a permitted Founder Ops tenant, a supported provider connection, configuration and mapping validation, the deployed integration revision, independent provider readback, and a scoped canonical record and source lineage. Repeat with a permitted headless client without involving the Workbench.
