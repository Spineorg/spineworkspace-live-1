# Platform authority activation boundary

Scope: draft PR #7 in `SpineInnovTech/spineworkspace-live-1` only. This is a review docket, not an activation authorization. Local tests use signed synthetic identities, current membership callbacks, approval callbacks, synthetic provider state and disposable MySQL. None establishes an independent external identity or a live provider grant.

## Implemented server and user entry points

`apps/platform/api/boot.ts` exports `createPlatformApp`, `createKnowledgeRuntime` and `createPlatformKnowledgeAuthority`. The normal executable still starts the consolidated Node server. A reviewed composition can register current authority and the durable Knowledge runtime without starting a second unconfigured listener. Default missing authority is closed; readiness reports the missing membership, human approval and Knowledge runtime adapters.

`current-authority.ts` verifies the bearer through the existing OneAuth verifier, then resolves current server-owned tenant/workspace membership. Principal, membership state, role, policy version, expiry, credential kind and exact scope must agree. Human approval requires a human session, not a gateway assertion. Unknown roles do not inherit capabilities. An identity profile in MySQL is not a current membership grant.

`execution-authority.ts` requires a current organization-owned connection and a canonical approval adapter. The browser displays the persisted immutable plan, records the review reason and confirmation, and sends its exact reviewed hash. The server validates the returned approval claims against the frozen plan and current human, then rechecks membership and connection before dispatch. Request labels cannot establish profile verification. Global Cloudflare credentials and unreviewed onboarding provisioning cannot supply tenant authority. The existing onboarding provision route remains closed pending its approved adapter.

Workbench and the first-party tRPC client share one authenticated session bridge. Session, organization or user changes clear cached scope. The configured `VITE_PLATFORM_API_URL` is used for separate frontend requests with the current bearer and same-origin cookie policy. The API uses an exact origin allowlist, including final tRPC responses. Neither that setting nor a successful local browser test chooses or deploys a Netlify site.

## Canonical owner contract that remains unresolved

The existing Govern owner (`services/govern`, `packages/capability/src/d1-stores.ts`) persists execution plans, governance decisions, human decisions, approval token uses and execution idempotency. Its authority also depends on current tenant/workspace membership, capability registry, policy snapshots, service-domain trust and approval signing/replay custody.

Its `ExecutionPlan` carries an `xpl_*` identifier, a bare 64-hex content hash, actor type, normalized input, expected effects, risk/reversibility, resolved route, connection ID, idempotency and domain authority. The Platform governed plan uses a `sha256:` digest with operation, payload and expected-state assertions. It does not yet carry the canonical decision/policy/plan references required to substitute one for the other. Returning matching fixture claims is not that bridge.

The existing governance client has preparation and human-decision endpoints. Before wiring them, the owner must identify the isolated approved Govern/Connections authority and approve the precise canonical-plan/ref/hash/policy mapping and atomic replay contract. D1 SQL uses `ON CONFLICT`, `julianday` and triggers; it is not a drop-in MySQL membership or approval store. No database engine, identity vendor or runtime ownership was changed. An adapter must preserve atomic replay winner counts rather than treat an unreported update count as success.

The current frontend has Clerk integration; other packages contain Neon/BetterAuth contracts. This docket does not select between them. No external identity, provider credentials or Cloudflare bindings were configured in the isolated environment used for the proof.

## Exact activation prerequisites

| Owner input | Acceptance proof required before release |
| --- | --- |
| Approved isolated identity and current membership authority | Independently authenticated host and first-party user; correct issuer/audience; human versus gateway identity; current role, tenant/workspace membership, expiry and revocation; denied cross-tenant requests. |
| Approved Govern/Connections owner and plan mapping | Canonical immutable plan, policy and human-decision references; current approver permission; exact reviewed hash; atomic token replay use; restart/retry; no approval on a different frozen plan. |
| Organization-owned provider connection | Exact organization/account and narrow operations; custody/refresh/revocation; current binding recheck; independently scoped readback credentials where required. No personal-account substitution. |
| Knowledge source authority | Exact repository ID/ref/path and publication/ACL reviewer scope; revision-bound approval; source membership revocation; authenticated durable delivery and retained immutable source heads. Full per-source manifests must report omissions. |
| Approved non-production execution sandbox | One authorized synthetic write, independent operation-specific readback, mismatch/refusal, persisted receipt/event/projection, replay/recovery and fresh Workbench view. Health update remains closed until its required assertions are reviewed. |
| New-environment infrastructure mapping | Explicit MySQL rollout/legacy holds and rollback fence; Cloudflare roles and resource IDs if selected; separate Netlify frontend site/origins through the authorized account. No legacy binding inference. |

The selected direction is **Bitbucket primary after verified cutover, with Pipelines-only CI including pre-cutover seed verification**. GitHub `SpineInnovTech/spineworkspace-live-1` remains the current source record until then; preserve PRs #6/#7 and history. An initial exact-SHA seed into a distinct private Bitbucket repository is permitted only after verified repository/project/workspace UUID mapping, access, private visibility and destination safety, followed by exact-SHA readback and cutover review. Continuous GitHub-to-Bitbucket production mirroring stays disabled; any future Bitbucket-to-GitHub mirror is deferred. The [phase-gated runbook](../../ci/BITBUCKET_PRIVATE_MIRROR.md) defines the separate seed, cutover and non-deploying Pipelines gates. **37 focused tests and 3 independent review probes passed at `72d724778affd4ea1e529e1bd8799b28e0d0986c` (local only):** the revised one-shot seed and phase guards were independently reviewed; the earlier continuous-mirror result is historical. Historical GitHub Actions zero-job startup failures remain historical; do not retry or apply old workflow patches. Retire old Actions triggers through owner-approved review before sole-lane activation. Local checks do not satisfy a runner gate, authorize a merge, or establish live readiness.

NotebookLM remains a human read projection of curated Drive documents. It is not the query backend, approval owner or a destination for raw records. Vault sessions/decisions, external provider feeds, Drive projection publication, Fabric binary readback and cross-host live reconciliation remain separately scoped gates.

Parent-verified frontend boundary: access to Netlify team Spine Innovtech (`spineworkspace`) only. Existing sites and Bitbucket `iworg/spineworkspace-live` are forbidden inputs and may not be changed. A distinct new frontend project/preview remains unverified. Keep preview/build automation disabled for the first push; enable only a deliberate access-protected preview after verifying anonymous denial. Repository privacy is not preview URL protection. Team access is not resource, seed, cutover or CI proof.
