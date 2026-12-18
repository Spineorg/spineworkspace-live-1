# ADR-2026-12-18-01: Spine Fabric storage, One Auth on Clerk, and the agent runtime

**Status:** Proposed. Awaiting founder acceptance. Declared configuration only: nothing in this record is deployed, configured in a vendor account or observed.
**Date:** 2026-12-18
**Decider:** Founder. Source: the founder's proposed decision record "Spine Fabric, One Auth & Agent Runtime" (18 December 2026, marked "not a deployment claim"), which answers the founder's spoken notes of the same day. This record is the repository's own account of that document; the document itself is not copied into the repository.
**Applies accepted rules of the same day:** [ADR-2026-12-18-02](ADR-2026-12-18-02-one-home-per-record.md), one home per record, including "no R2"; and [ADR-2026-12-18-03](ADR-2026-12-18-03-access-through-api-mcp-registry-and-host.md), access through API, MCP, the MCP registry, host capabilities and Spine. Where the founder's document and those accepted rules differ, the accepted rules apply and the difference is stated below.
**Builds on (accepted):** `data-plane-split`, `memory-layer-separation`, `multimodal-spine-fabric`, `four-hard-walls`, `governed-execution-chain`, `model-delegation-and-agent-runtime`, `twin-agent-federation`, `host-first-capability-reuse`, `cross-host-capability-federation`, `continuity-bridge-runtime`, `ai-extraction-and-mapping`, `admin-only-kpi-mapping`, `canonical-business-roles`, `service-management-control-plane`, `cloudflare-first-runtime`.
**Declared configuration:** [`config/infrastructure/storage-ownership.json`](../../../config/infrastructure/storage-ownership.json), [`config/identity/clerk.json`](../../../config/identity/clerk.json), [`config/agents/ownership.json`](../../../config/agents/ownership.json), [`config/connectors/composio.json`](../../../config/connectors/composio.json), [`config/models/routing-policy.json`](../../../config/models/routing-policy.json).

## Context

The founder's spoken notes of 18 December 2026 cover nine points:

1. Cloudflare is the primary operational platform, and Neon Postgres is the canonical Fortress.
2. Where organizational, personal and agentic memory live.
3. The complete knowledge base lives in Notion (shared), with Obsidian as an optional personal vault.
4. Exa is used for knowledge fetching and linking.
5. Files, images and media go in R2.
6. Models and routing must be deployed and used.
7. What must be configured in Clerk for authentication and authorization.
8. Which agents are covered.
9. How Composio is used.

The founder's document answers them in five sections and adds an order of proof. Later the same day the founder accepted three further rules: one home per record, no R2 (replacing note 5), and access through every channel rather than API calls only.

## How each item is classified

Every item below carries one of four labels:

- **Covered:** an accepted decision already says it; the decision id is cited.
- **New:** no accepted decision says it; this record proposes it.
- **Conflict:** it disagrees with an accepted decision or with the code. Both sides are cited, and the item is left as an open question (OQ-n). Nothing here resolves a conflict.
- **Replaced:** an accepted rule of 18 December changes the document's wording. The rule is cited.

## 1. Storage ownership

| Layer | Stores | What lives there | Authority | Label |
|---|---|---|---|---|
| Organization memory | Neon PostgreSQL (Fortress) | Canonical entities and relationships, schema versions, KPI definitions, approved knowledge revisions, provenance, plans, receipts and promotion evidence, scoped by tenant and workspace, with account and role policy enforced | Canonical | Covered by `data-plane-split`, `memory-layer-separation`, `multimodal-spine-fabric` and `base-spine-schema-first`. Approved knowledge revisions are new (section 2). The code also keeps organization memory in D1 `org_memory`; this is duplicate D-05 under ADR-2026-12-18-02. |
| Personal memory | Neon PostgreSQL, separate owner-scoped records | Preferences, private notes and opted-in continuity. No organization-wide or agent access by default. A personal-to-team promotion is explicit and recorded. | Canonical, owner-scoped | Covered by `memory-layer-separation` and `four-hard-walls`. "No agent access by default" is new and is OQ-7. The code also keeps personal memory in D1 `personal_memory`; this is duplicate D-06. |
| Agentic memory | Durable Objects; Neon PostgreSQL | Durable Objects hold live run coordination, leases and checkpoints. Neon holds scoped run records, durable approved continuity and evidence metadata. Large inputs, outputs and traces are kept as digests, summaries and references. Proposals are not business truth. | Durable Objects: operational. Neon: canonical. | Run scoping is covered by `model-delegation-and-agent-runtime`. Durable Object coordination is new. The document put large payloads in R2; this is **replaced** by ADR-2026-12-18-02 rule 5, and where full payloads are kept is OQ-19. The two Neon run ledgers are a conflict (OQ-8). |
| Operational state | Cloudflare D1, KV, Queues, Workflows | D1 holds intake state, dedupe keys and cursors, plus read models only where they hold D1-owned data. KV is a cache only. Queues carry durable delivery, retries and dead letters. Workflows run multi-step sync, review, reconciliation and retention. Each record has one write owner, and no truth is written in both directions between D1 and Neon. | Operational; KV is cache | Covered by `data-plane-split`. Workflows and "KV is cache only" are new refinements. The document's "operational read models" in D1 is narrowed by ADR-2026-12-18-02. Conflicts in code: KV `CONNECTOR_STATUS` is used for webhook tenant attribution and as a durable job store (duplicates D-03 and D-04), and a D1 database named `spineworkspace-canonical-spine` carries canonical tables (D-07, D-08). |
| Files, images, media and raw evidence | Source systems; Neon references | The bytes stay where they already live (Notion, Google Drive, email, Slack, provider APIs). Neon keeps the source, provider object id, revision or version, digest, media type, size and access policy. D1 keeps intake state only, with no field duplicated from the Neon reference. Bytes are fetched on demand through the access channels, with access rechecked each time. Previews are derivatives. | Neon reference: canonical. Bytes: source system. | The document said "private R2"; this is **replaced** by ADR-2026-12-18-02 rule 5. Files uploaded directly into Spine with no source system are OQ-19. The accepted text of `data-plane-split`, `cloudflare-first-runtime` and `multimodal-spine-fabric` still names R2 or object storage (OQ-27). |
| Semantic retrieval | Cloudflare Vectorize first; Neon pgvector only as a comparison if needed | A derived index of vectors and record ids with server-set tenant and workspace keys. It holds no content and is not an authority. Hyperdrive is a route to PostgreSQL used inside the owning service, not a database or an independent truth. | Derived | New. Conflicts in code: content in AI Search uploads and Vectorize metadata (D-11), and AI Search and Vectorize sharing one binding name (OQ-20). |

**Write owners.** Each record family has one owner:

| Records | Writer |
|---|---|
| Canonical entities | Pipeline canonical writer, Neon through Hyperdrive (`services/pipeline/src/canonical/canonical-writer.ts`) |
| Organization memory events and profiles | Platform organization-memory service (`apps/platform/api/services/organization-memory.ts`) |
| Governed plans and receipts | Governed execution (`packages/database/src/governed-execution.ts`) |
| Workspace membership | The Platform: onboarding provisioning today, and Clerk reconciliation once built (section 3) |
| Approved knowledge revisions | Knowledge Worker (new) |

`config/infrastructure/storage-ownership.json` lists each store's wrangler bindings and estate entries.

## 2. Knowledge base, retrieval and Exa

**Knowledge base.**

- **Notion** is the shared authoring home.
- **Obsidian** is an optional personal Markdown vault. The two are not synchronized authoring masters (new).
- **Ingestion** takes only named, authorized Notion sources into the Knowledge Worker, capturing page id, source revision or digest, provenance, access policy and deletions (new). This is consistent with the synthetic knowledge slice in `docs/knowledge/continuous-sync.md` and `services/knowledge/src/sync/contracts.ts`, which already carry source-revision provenance, tombstones and approval states.
- **Content.** The document kept versioned content and attachments in private R2; that is **replaced** by ADR-2026-12-18-02 rule 5. Page content and attachments stay in Notion, which keeps its own history, and Spine keeps references and digests.
- **Approved revisions** live in Neon (new). Whether an approved revision keeps bounded text is OQ-18.
- **The Book of Records** is a human-readable view. It is already a Workbench projection (`packages/workbench-config/src/projection-registry/work/book-of-records.ts`), not a store.
- **NotebookLM** may read approved sources but is not the runtime lookup endpoint. This matches `docs/knowledge/continuous-sync.md`, which already says "NotebookLM is not the query backend".
- **Obsidian vaults** stay local unless their owner explicitly selects content to import (new, consistent with `memory-layer-separation`).
- **Reaching Notion** follows ADR-2026-12-18-03: the host's Notion connection first, then a Notion MCP server or managed provider through the registry and tenant pool, then the Notion API. Which organization-level credential the Knowledge Worker uses is OQ-21.

**Retrieval.** Agentic Home, Twin, Workbenches and authorized hosts consume the same Knowledge API and the same MCP tools, and the MCP tools are listed in the MCP registry (ADR-2026-12-18-03). Part of this exists: `apps/platform/api/routes/knowledge-read.ts` serves `POST /api/knowledge/read` and the internal MCP alias `/api/v1/spine-network/tools/:name` for `get_relevant_knowledge`, `get_decisions`, `get_permitted_memory` and `get_my_continuity`. It still returns `503 knowledge_authority_unconfigured` until a current-membership verifier is wired.

The pipeline (new):

1. Verify the principal and scope.
2. Search only permitted candidates: keyword search, plus vectors where justified.
3. Recheck current membership, the record's access policy and revocation.
4. Resolve the exact Neon revision and fetch the cited source content on demand.
5. Return cited results.

The index is never the access-control boundary, and index lag must not expose a revoked record. `docs/knowledge/continuous-sync.md` already requires search hits to be candidate ids that are rehydrated before return. There is a conflict in code: `services/knowledge/src/knowledge-authority.ts` checks the role in D1 `tenant_users` (duplicate D-01).

**Exa.** The founder's note "XA" is read as Exa. Exa is used only for public-web discovery and source suggestions (new). The Knowledge Worker resolves links, removes duplicates and records citations itself. No private text, identifiers or confidential queries are sent to a public search vendor, whichever channel is used: host-connected Exa MCP, the registry's `exa-code` entry in `config/capabilities/mcp-global.json`, or the Exa API with `EXA_API_KEY`. The channel is OQ-22.

## 3. Clerk configuration and authority

Clerk is already the One Auth issuer behind `ONE_AUTH_ISSUER`, `ONE_AUTH_AUDIENCE` and `ONE_AUTH_JWKS_URL` (`cloudflare-first-runtime`, ADR-2026-12-13-01 decision 5). `config/identity/clerk.json` lists, per environment, what must be configured and where each setting belongs.

| Item | Label |
|---|---|
| Separate development and production Clerk instances, and an isolated staging setup with its own origins and credentials. Never use a production session for tests. | New. How staging is built is OQ-5. |
| Verify frontend domains and approved redirects per environment. | New. `CLERK_FRONTEND_HOST` and `WORKBENCH_ORIGINS` exist. |
| Publishable keys in frontend configuration; secret keys and webhook signing secrets only in server-side secrets. | Covered for the publishable key by ADR-2026-12-13-01 decision 2 (`VITE_CLERK_PUBLISHABLE_KEY`). The webhook signing secret is new (OQ-24). |
| Keep the existing verified email and Google sign-in paths for the first proof, and test migration of existing identities without matching on an unverified email. | New (OQ-26). |
| Enable Organizations, define the invitation and organization-creation policy, and require an active organization for organization routes. | New. Conflict in code: the Platform takes `tenant_id` and `workspace_id` from claims in the `spine-runtime` JWT template, not from the active organization (OQ-2). |
| Define the roles org admin, operator, member and viewer. Define access to records, connector administration, proposal, approval and audit separately. Govern the Platform Owner role separately. | **Conflict** with the code's membership roles and the 13 business roles (OQ-1). |
| Verify sessions server-side: signature and issuer, expiry, trusted authorized parties, and audience where applicable. | Partly covered. `apps/platform/api/services/one-auth.ts` checks signature, issuer, audience, `sub` and `exp`. It does not check authorized parties (`azp`), and two audiences are in use (OQ-3). |
| Map the verified Clerk user and organization ids to the Spine principal and tenant, then check active membership, workspace, role, domain and account id. | Partly covered. `apps/platform/api/services/current-membership.ts` re-reads Neon `workspace_memberships` on every call (`admin-only-kpi-mapping`). The organization mapping is OQ-2, and no account-id check exists. |
| Never trust browser-selected ids as authority. | Covered. `apps/platform/api/services/current-authority.ts` rejects mismatched tenant, workspace and user headers. |
| Keep machine and MCP client identities and scopes separate from browser sessions and from user-delegated provider consent. | Partly covered by `host-first-capability-reuse` ("capability reuse is not credential reuse") and the `session` versus `gateway_assertion` credential kinds. Which issuer serves MCP clients is OQ-4. |
| A signed, replay-safe webhook for organization and membership changes, reconciling deletions and role changes, with delayed delivery tolerated. | New. No Clerk webhook handler exists in the repository. |
| Governed writes and sensitive reads need a fresh membership and policy check, or fail closed. | Covered by `admin-only-kpi-mapping` and the current-membership resolver, which never caches a decision. |
| Approval of the exact write plan is required; a Clerk role alone cannot execute a write. | Covered by `governed-execution-chain` and `four-hard-walls`. |
| Acceptance: real sign-in for two isolated test organizations, organization switch, wrong issuer or origin denied, cross-tenant and cross-account denial, membership revoked mid-session, and approval denied without authority. Customer Zero and production stay unchanged. | New, extending the BUILD_SEQUENCE phase 1 proof. |

**OQ-1, role mapping (open; nothing is decided here).** The document proposes Clerk organization roles org admin, operator, member and viewer, with Platform Owner governed separately.

The code has two other role sets. `packages/database/src/workspace-membership.ts` and the `workspace_memberships` CHECK constraint (`packages/database/migrations/replit/0005_workspace_memberships.sql`) declare five membership roles: `owner`, `admin`, `manager`, `approver` and `member`. The brief that started this record described them as owner, admin and member; the code declares five. `apps/platform/api/services/current-authority.ts` also accepts the legacy `role:founder` and `role:bizops`. Separately, `contracts/role-domains.ts` defines 13 business roles, which select Workbench domains only (`canonical-business-roles`).

Proposed mapping, for the founder to accept or change:

| Proposed Clerk role | Membership role | Permissions today (`packages/capability/src/role-permissions.ts`) | Gap |
|---|---|---|---|
| Platform Owner (separately governed) | None | — | A Spine-side administrative grant outside tenant memberships. No code exists. It must not be a tenant `owner`. |
| org admin (`org:admin`, the Clerk default and creator role) | `admin`; the organization's first member stays `owner` through onboarding provisioning | Work read and write, store proposals, Twin ask and assign, `proposal:approve`, governance read, `capability.execute`, `domain:*` | `admin-only-kpi-mapping` checks for the `admin` role only, so today an `owner` without `admin` cannot map KPIs. |
| operator (custom `org:operator`) | `manager` | Work read and write, `capability.execute`, `proposal:approve`, governance read, Twin ask | Connector administration has no permission in code. `manager` and `approver` are identical today. |
| member (`org:member`, the Clerk default) | `member` | Work read and write, Twin ask | — |
| viewer (custom `org:viewer`) | None | — | Every code role has `work:write`. A read-only role needs a new membership role or a restricted permission set. |
| None | `approver` | Same as `manager` | Could become a separate permission, for example `org:approvals:approve`, instead of a role. |

Further points under OQ-1:

- The founder asks for access to records, connector administration, proposal, approval and audit to be defined separately. In Clerk these would be custom permissions in the form `org:<feature>:<permission>`.
- Clerk's documentation states that custom roles in production require its B2B Authentication add-on. The founder stated on 18 December 2026 that the account is already on a paid Clerk plan, so cost does not rule custom roles out; whether that plan includes the add-on is not yet verified (OQ-6). The alternative remains Clerk's default `org:admin` and `org:member`, with the finer roles held only in Neon.
- Whatever the mapping, Clerk role claims are not authority. The server reads current membership from Neon, its one home under ADR-2026-12-18-02, and Clerk changes reach Neon through onboarding and the webhook.
- Business roles are not Clerk roles.

## 4. Agents and ownership

`config/agents/ownership.json` records each agent's first responsibility, what it may not do, and its registry ids. `config/agents/registry.json` is generated from `packages/agents/src/registry.ts` by `tools/sync-agents-registry.mjs` and is checked for drift by `tests/connectors-skills-agents.test.mjs`, so it is not edited by hand.

| Agent or capability | First responsibility | Registry ids | Label |
|---|---|---|---|
| Twin / Agentic Home | User-facing context, proposals and run history, using shared Platform APIs with no second backend | `twin-coordinator` | Covered by `twin-agent-federation` (ADR-2026-12-13-04 decision 7). |
| Knowledge Worker / Continuity Bridge | Authorized knowledge retrieval and cross-host handoff with exact source and revision provenance | None | Covered as a runtime by `continuity-bridge-runtime` and `cross-host-capability-federation`. As an agent it is new and unmapped. |
| Discovery / Triage | Identify sources and route incoming artifacts to workspace and review queues. It may not activate providers or promote truth. | None. Runtime classes `DiscoveryAgent` and `TriageAgent` exist in `services/iw-agent-runtime`, and `TriageWorkflow` in `services/intelligence`. | New and unmapped (OQ-9). |
| Schema Mapper / Resolver | Suggest mappings and KPI extraction, validate input, output and provenance, and propose promotion only | None. Runtime class `SchemaAgent`; `services/schema-ai`. | Covered by `ai-extraction-and-mapping` and `admin-only-kpi-mapping`. Unmapped in the registry (OQ-9). |
| Hermes / governed execution | Validate the exact approval and binding, execute, read back independently, reconcile, then record the receipt. Policy enforcement is deterministic and not delegated to a model. | None by design: Hermes is not a model agent | Covered by `governed-execution-chain`. |
| Coworker / Adaptive Autotuner (later) | Delegate scoped work, or recommend policy and workflow improvements, with no self-approval or direct promotion | None. `CollaborationLogAgent`, bound as `COWORKER_AGENT`, and `AdaptiveAutotunerAgent` are already bound in `services/iw-agent-runtime/wrangler.toml`. | New, later. **Conflict:** unregistered runtime agents are against `twin-agent-federation` ("one registry is the source of truth") (OQ-9). |

The eleven registered domain and platform agents (Renewal, ChurnShield, SuccessPilot, DealDesk, TemplateForge, Connector Audit, Evidence, VaultGuard, DataSentinel, ArchitectIQ and Marketplace Onboarding) and the external `spine-guide` agent stay under `twin-agent-federation`.

**Access (ADR-2026-12-18-03).** Agents use host capabilities first, then registry MCP tools, then APIs. They may also call Spine itself through the public tools, the Spine API or the stdio package. A write still goes through governed execution.

**Run records.** Every run records tenant and workspace, principal, model and provider, purpose, exact source revisions, timestamps, outcome and usage. Secrets never enter model context or logs. Read-only inference can propose but cannot write canonical records. The last two are covered by `model-delegation-and-agent-runtime`, `four-hard-walls` and `twin-agent-federation`. The field list is new.

The code differs:

- `agent_runs` (`contracts/model-delegation.ts`, `packages/database/src/model-delegation.ts`) has no principal, no purpose, and only an integer context revision.
- `spine.intelligence_runs` (`packages/model-gateway/src/intelligence/contract.ts`, `ledger.ts`, `sql-migrations/111_intelligence_runs.sql`) has principal, intent, context version, anchors, route provenance and usage. It also persists the user's `question` text, against `model-delegation-and-agent-runtime` ("prompt text is not persisted by default").
- The registry runner returns simulated runs (`packages/agents/src/runner.ts`).

All three are OQ-8.

## 5. Composio as one tool provider

| Item | Label |
|---|---|
| An optional connector adapter. Not Spine identity, model routing or the canonical capability registry. | Covered in part by `host-first-capability-reuse` (a managed provider is a lower rung) and `infra/composio/runtime.json` ("not a compute runtime, a tenant binding, or execution authority"). The rest is new. |
| Composio tools reach hosts through the tenant MCP pool and the MCP registry, not through a separate API path. | Required by ADR-2026-12-18-03. |
| In development, start with one read-only toolkit and minimum scopes. | New. The first toolkit is OQ-13. |
| Map the verified tenant, workspace and principal plus an explicit ConnectionBinding to an opaque Composio user id and an exact connected-account id. Never use email as the key, and never pick an account implicitly. | Partly covered by code. `services/gateway/src/managed-provider-connections.ts` derives an opaque `sw1_` id from environment, tenant, workspace and actor, never from email. **Conflict:** `services/connector/src/routes/composio-sync.ts` uses "the newest active account", and `services/connector/src/lib/composio.ts` discards the `connected_account_id` that a Connect Link returns (OQ-10). Whether the id derivation is keyed is OQ-12. |
| A separate Composio project per environment, the API key held server-side, and a restricted mapping and consent audit instead of provider OAuth secrets. | `COMPOSIO_API_KEY` is server-side. The environment names differ (`MANAGED_CONNECTION_ENVIRONMENT` uses development, preview and production) (OQ-5). **Conflict:** the code's "token" mode returns provider access tokens to the loader (OQ-11). |
| Flow: authenticated install, approved Connect Link, confirm the provider account and scopes, register the binding in the tenant MCP pool, policy-filtered tool discovery, invoke the exact allowed tool through the Gateway, then normalize and record provenance. | New as a single flow. The Connect Link and status calls exist. The binding record is D1 `managed_connection_intents`, which is duplicate D-02. |
| Source consent is reused by authorized hosts where it covers the binding; independent host authorization is still required. | Covered by `cross-host-capability-federation` and `host-first-capability-reuse`. |
| Writes are off in the first test. Later writes need a frozen approval, idempotent execution, independent provider readback and re-ingestion. | Covered by `governed-execution-chain`. |
| Revoking the binding removes discovery and blocks execution. | Partly in code (`revokeConnections`; the revocation tables are duplicate D-02). |

## 6. Model routing

| Item | Label |
|---|---|
| models.dev supplies catalog metadata only, not inference, credentials or permissions. | Covered by `model-delegation-and-agent-runtime`. |
| A Spine-owned allowlist by purpose, data classification, model capability, cost and tenant policy. | New. `packages/model-gateway/src/connected-model-routes.ts` enforces tenant, principal, workspace, platform policy grants, intent, capability floor and tier. It receives `dataClassification` but does not enforce it (OQ-16), and it does not enforce cost. |
| The first route is one provisioned OpenAI API route on synthetic, read-only inputs. | New. **Difference:** `packages/models.dev/src/catalog.ts` declares an Anthropic primary with an OpenAI fallback for every profile (OQ-14). |
| Kimi is added only after verifying the exact Moonshot API or approved hosting route, its terms, credentials and billing. An interactive coding subscription is not assumed to cover Platform calls. | New. No conflict with `kimi-host-connector`, which covers Kimi as a host environment; a host model route is a handoff (`HostModelHandoffRequiredError`), not a Platform call (OQ-17). |
| Cloudflare AI Gateway may carry supported routes, with request-body logging bypassed for sensitive inputs. | New. `packages/model-gateway/src/tenant-model-gateway.ts` derives the AI Gateway endpoint, but no code sends `cf-aig-collect-log-payload: false` or `cf-aig-collect-log: false`. |
| No silent fallback across provider or data boundaries. | Partly covered (`model-delegation-and-agent-runtime`; `tenant-model-gateway.ts` refuses to switch transport silently). Differences are listed under OQ-15. |
| Log metadata and persisted runs, not private prompts by default. | Covered by `model-delegation-and-agent-runtime`. **Conflict:** `spine.intelligence_runs` stores the question text (OQ-8). |

`config/models/routing-policy.json` lists the code differences in full.

## 7. Order of proof (proposed)

The document's order, adjusted for "no R2":

1. Service Management preview and inventory.
2. One signed, isolated file, image or media ingestion. The bytes stay in their source system. Exact source readback checks the digest. D1 holds intake state and an explicitly owned Neon canonical revision holds the reference, with no field duplicated.
3. One authorized knowledge revision, including withdrawal, plus one read-only Composio binding.
4. One real, persisted model run.
5. Agentic Home consumes the registry and runs, and the same entity renders in two domain-role projections.
6. Approved cross-host writeback, readback, re-ingestion and revocation, before production.

The document notes that an existing local D1/R2 branch is evidence for the first storage slice only, and that staging identity, policy and bindings are not proven. That branch is not identified in this repository, and with no R2 only its D1 part could serve (OQ-23).

This order differs from the binding `docs/planning/BUILD_SEQUENCE.md`. The comparison is recorded as a dated amendment in `docs/planning/MASTER_PLAN.md` §11; the binding order is unchanged until the founder accepts this record.

## 8. Open questions

Each question below links to a pending item on a decision in the register.

| # | Question |
|---|---|
| OQ-1 | Role mapping (section 3). |
| OQ-2 | Organization to tenant mapping. The code reads `tenant_id` and `workspace_id` from `spine-runtime` template claims, while the document maps the verified Clerk organization id server-side. Options: a server-side Neon map keyed by Clerk organization id, or template claims sourced from organization metadata. Also: one tenant per organization, and how a workspace is chosen. |
| OQ-3 | Authorized parties are not checked. Audiences differ: `spine-runtime` in Docker, `tools/bind-secrets.mjs` and the host plugins, against the default `https://mcp.spineworkspace.com` in `services/gateway/src/lib/jwt.ts`. |
| OQ-4 | MCP client issuer. The host plugins and `services/one-auth` point to `https://auth.spineworkspace.com`; browser sessions use the Clerk issuer in `ONE_AUTH_ISSUER`. Whether these are one Clerk-backed issuer is not settled. |
| OQ-5 | Environments. The document says development, staging and production. Clerk gives each application one development and one production instance, so an isolated staging setup needs either a separate Clerk application (recommended) or a production instance on a staging domain. The code also uses development, preview and production (Composio) and development, customer_zero and external (deploy profiles). |
| OQ-6 | Custom Clerk roles in production require Clerk's B2B Authentication add-on. Founder, 18 December 2026: "i already have paid clerk", so cost does not rule custom roles out. Not yet verified that the plan includes the add-on: the Clerk connection used on 18 December returned Unauthorized. |
| OQ-7 | Does the person's own Twin count as "agent access" to personal memory? Recommendation: the Twin acting for its owner may read that owner's personal memory; no other agent may. |
| OQ-8 | Which run ledger is the run record (`agent_runs` or `spine.intelligence_runs`); the stored question text; simulated registry runs. |
| OQ-9 | Unregistered runtime agents in `services/iw-agent-runtime`: `DiscoveryAgent`, `SchemaAgent`, `TriageAgent`, `CollaborationLogAgent`, `AdaptiveAutotunerAgent`, `ConfigurationAgent` and `TenantBrainDO`. Register or retire each. |
| OQ-10 | Composio: record the exact connected-account id on the binding instead of using the newest active account. |
| OQ-11 | Composio "token" mode. Composio's documentation says connected-account responses redact credentials and that reading account state is not a supported way to get tokens. The proposal uses proxy mode only for the first test. |
| OQ-12 | Composio user id. An unkeyed SHA-256 over known ids is pseudonymous but anyone who knows the ids can recompute it. A keyed derivation would need a server-side secret. |
| OQ-13 | First Composio toolkit. Recommended: HubSpot, read-only, with the read scopes already declared in `infra/composio/runtime.json`, because Founder Ops needs CRM coverage. Not decided. |
| OQ-14 | Default model routes: an Anthropic primary with an OpenAI fallback are declared, against a single OpenAI route first. |
| OQ-15 | Fallbacks. `omni-route-adapter.ts` defaults to `best_effort` for two profiles. `local-omni-route.ts` maps fallbacks across providers. `FreeModelRouter` retries across free endpoints. `services/intelligence` reaches OpenRouter through AI Gateway without `allow_fallbacks: false`. For each: retire it, or make it explicit, recorded and policy-approved. |
| OQ-16 | Enforce data classification at route resolution. |
| OQ-17 | The exact Kimi route, terms, credentials and billing, and the setting name for the credential. |
| OQ-18 | Whether approved knowledge revision text is held in Neon, bounded, for keyword search and citations, or fetched from the source each time. |
| OQ-19 | Bytes with no source system, and full agent payloads: Durable Object storage within its per-object limits, bounded payloads in Neon, or an external object store. |
| OQ-20 | `AI_SEARCH` is declared as a Vectorize binding, but the code calls it as an AI Search instance, which indexes content by design. Keep Vectorize only? |
| OQ-21 | The organization-level Notion credential for the Knowledge Worker. Options: a Notion internal integration (planned `NOTION_INTEGRATION_TOKEN`), the existing Notion OAuth app (`NOTION_CLIENT_ID` and `NOTION_CLIENT_SECRET`), or Composio's Notion toolkit. |
| OQ-22 | The Exa channel for the Platform: host or registry MCP, or the API with a planned `EXA_API_KEY`. |
| OQ-23 | Which branch is the "existing local D1/R2 branch". |
| OQ-24 | Webhook secret name. Recommended: `CLERK_WEBHOOK_SIGNING_SECRET`, the name Clerk's `verifyWebhook()` reads by default. `apps/docs/platform/INTEGRATION_REMOVAL_PLAN.mdx` mentions `CLERK_WEBHOOK_SECRET`. |
| OQ-25 | Which service answers membership reads for Workers (ADR-2026-12-18-02 open item 4). |
| OQ-26 | Migrating existing identities: D1 `tenant_users`, the Neon Auth users behind `apps/admin` (`retire-legacy-admin-console`, proposed) and Clerk users are linked only by an explicit invitation or a verified email, never an unverified one. |
| OQ-27 | Formally removing R2 from the accepted text of `data-plane-split`, `cloudflare-first-runtime` and `multimodal-spine-fabric` needs a superseding ADR. |

## 9. Setting and secret names

Only names are recorded; there are no values. Existing names are reused:

- **Frontend configuration:** `VITE_CLERK_PUBLISHABLE_KEY`, `CLERK_FRONTEND_HOST`, `VITE_PLATFORM_API_URL`.
- **Server-side settings:** `ONE_AUTH_ISSUER`, `ONE_AUTH_AUDIENCE`, `ONE_AUTH_JWKS_URL` (with the aliases `CLERK_ISSUER` and `CLERK_JWKS_URL`), `WORKBENCH_ORIGINS`, `DATABASE_URL`, `MANAGED_CONNECTION_ENVIRONMENT`, `COMPOSIO_BASE_URL`, `COMPOSIO_CALLBACK_URL`, `AI_GATEWAY_ID`, `AI_GATEWAY_ACCOUNT_ID`, `CLOUDFLARE_AI_GATEWAY_URL`, `OPENAI_BASE_URL`.
- **Server-side secrets:** `CLERK_SECRET_KEY`, `COMPOSIO_API_KEY` (bound per environment to that environment's Composio project), `OPENAI_API_KEY`.

Names that are planned but not yet referenced by the code:

| Name | Kind | Purpose |
|---|---|---|
| `CLERK_WEBHOOK_SIGNING_SECRET` | Server-side secret | Verifies Clerk webhooks |
| `ONE_AUTH_AUTHORIZED_PARTIES` | Server-side setting, not a secret | The `azp` allowlist |
| `EXA_API_KEY` | Server-side secret | Platform use of Exa |
| `NOTION_INTEGRATION_TOKEN` | Server-side secret | Only if OQ-21 chooses an internal integration |

A Kimi credential is not named until OQ-17 is settled. The environment settings contract is maintained in a separate change and is not edited by this record.

## Consequences

- Storage, identity, agents, Composio and routing are declared in one place, and every difference from the code has an id.
- Accepting this record changes no binding build-order text. The founder accepts or amends the order in MASTER_PLAN §11 separately.
- Several existing Worker paths (D1 membership, D1 memory, KV attribution, content in indexes) must change before the corresponding proofs can pass.

## Non-goals

This record provisions, migrates, deploys or deletes nothing. It configures no Clerk, Composio, Notion, Exa, OpenAI, Moonshot or Cloudflare account, copies no secret and claims no production readiness.

## Evidence

- `config/infrastructure/storage-ownership.json`, `config/identity/clerk.json`, `config/agents/ownership.json`, `config/connectors/composio.json`, `config/models/routing-policy.json`.
- `config/infrastructure/estate.json`, `docs/knowledge/continuous-sync.md`, `apps/platform/api/routes/knowledge-read.ts`.
- `apps/platform/api/services/one-auth.ts`, `apps/platform/api/services/current-membership.ts`, `packages/database/src/workspace-membership.ts`, `contracts/role-domains.ts`.
- `packages/agents/src/registry.ts`, `packages/model-gateway/src/intelligence/contract.ts`, `contracts/model-delegation.ts`.
- `services/connector/src/lib/composio.ts`, `services/gateway/src/managed-provider-connections.ts`, `infra/composio/runtime.json`.
- `packages/model-gateway/src/tenant-model-gateway.ts`, `packages/model-gateway/src/connected-model-routes.ts`, `packages/models.dev/src/catalog.ts`.

## Pending evidence

Founder acceptance of this record comes first. After acceptance, each proof in section 7 must be observed in order, and each open question must be settled or moved to its own decision.
