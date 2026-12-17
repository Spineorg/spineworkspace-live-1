# SpineWorkspace Organization Connector and MCP Blueprint

**Date:** 11 December 2026  
**Status:** Proposed operating architecture and rollout plan—not a claim that connectors, listings, OAuth grants, or production executions are active.

## 1. Executive decision

Use a **lean internal operating stack** and a **governed connector control plane**. Do not buy or connect a tool for every department first. Each department needs four things:

1. An authoritative system of record.
2. A Spine connector or managed integration route with explicit objects, scopes, ownership, and readback.
3. A versioned domain pack containing KPI contracts, Workbench views, skills, and permitted agent operations.
4. An evidence path from discovery through installation, authorization, activation, execution, independent readback, and reconciliation.

The public MCP Registry is useful for discovery metadata. It is not the organization's runtime allowlist or security approval. Spine Marketplace should be the curated downstream registry. The MCP pool should execute only tenant-authorized tools after policy checks; it should not be the bulk-ETL engine, system of record, or authorization authority.

### Non-negotiable boundaries

- Existing applications remain authoritative systems of record.
- Loaders and normalizers handle backfills, scheduled synchronization, deduplication, and high-volume event ingestion.
- MCP handles governed discovery, reads, proposals, bounded actions, and independent readback.
- A checkout response does not grant entitlement. An API response does not prove a business outcome. A connector listing does not grant execution authority.
- AI output never writes directly to canonical Spine context. Consequential changes use proposal → approval → execution → independent readback → reconciliation.
- Secrets stay in Infisical or the approved secret manager. Tokens are never placed in tool schemas, prompts, logs, listings, or marketplace metadata.
- Official-provider MCP, managed OAuth, community MCP, and custom Spine connectors are different routes and must not be described interchangeably.

## 2. Current repository baseline to preserve

The current repository already provides these architectural starting points:

- `packages/integrations/src/index.ts` defines six connector entries: Salesforce, HubSpot, Slack, Notion, Google Drive, and Zendesk. It also defines available → installed → bound → enabled → healthy → authorized → executable lifecycle stages.
- `infra/composio/runtime.json` declares managed OAuth routes for those six providers. Its evidence is `not_observed`; this is not production proof.
- `services/mcp-connector/contracts/public-tools.json` contains 29 public semantic tools for context, goals, KPIs, work, evidence, preparation, approval, and governed storage.
- `services/mcp-connector/src/registry.ts` separates read and proposal tools and prevents internal capability aliases from crossing the public MCP boundary.
- `services/mcp-pool/src/index.ts` declares a tenant pool. It currently reports non-executable lifecycle states and zero installable items by current evidence.
- `packages/database/src/marketplace-registry.ts` provides listing and tenant-installation persistence for memory, MySQL, and PostgreSQL. Its Salesforce listing and installation are development samples, not live tenant evidence.
- `contracts/governed-execution.ts` separates tenant connector bindings, frozen action plans, execution receipts, independent readback, and sync journals.
- `contracts/role-domains.ts` defines the current 18 Workbench domains. The department matrix below preserves those domains and adds People, Legal/Compliance, IT/Security, and Procurement as proposed extensions.

No current production connector activation, tenant-owned OAuth grant, provider write, or independent live-provider readback is inferred from these files.

## 3. Recommended internal operating stack

These are defaults for IntegrateWise's own operation. Customer environments can use different systems behind the same canonical contracts.

| Capability | Default application or tool | Integration route and ownership | Decision and boundary |
|---|---|---|---|
| Founder and organization work | Kimi Work + Spine Workbench | Authenticated public Spine MCP, APIs, and Workbench projections | Use for goals, decisions, reviews, and governed proposals—not direct canonical writes. |
| Engineering assistance | Kimi Code + GitHub | GitHub official integration where approved; repository webhooks and API for canonical evidence | Keep code, reviews, releases, and SBOMs in GitHub. Agent-generated changes use pull requests. |
| Internal CRM and GTM | **HubSpot** | Existing registry-defined route; choose managed OAuth or verified official interface after review | Lean internal CRM. Do not also run Salesforce as an internal CRM. |
| Enterprise CRM reference | **Salesforce** | Priority custom Spine connector plus managed OAuth where suitable | First enterprise reference connector because of domain expertise and target customers. It is not a second internal CRM. |
| Support | **Zendesk** | Existing registry-defined route; official API for tickets, users, SLAs, comments, and readback | Canonical support queue and customer communication history. |
| Collaboration | **Slack + Google Workspace** | Slack managed OAuth; Gmail, Calendar, Drive through scoped official APIs | Google is the reference productivity profile. Microsoft 365 can be an alternate customer profile; do not duplicate both internally. |
| Knowledge and operating procedures | **Notion** | Existing registry-defined route | Policies, playbooks, briefs, decision context, and review ownership. Canonical records still carry source and freshness. |
| Product and programme delivery | **Jira + GitHub** | Official APIs/webhooks; verified provider MCP only for bounded actions after review | Jira owns cross-functional delivery; GitHub owns code and releases. Avoid adding a second project tracker. |
| Brand and campaign assets | **Canva** | Official API/export flows where suitable; Drive and Notion for approved-source records | Approved assets receive version, owner, claim review, and publication evidence. |
| Product analytics | **PostHog** | Custom event connector using the approved activation event taxonomy | Activation, feature adoption, funnel, cohort, and time-to-value signals. Do not treat login as verified activation. |
| BI and certified reporting | **Metabase + current operational datastore read replica** | Read-only SQL analytics connection; dbt only when transformations justify it | Do not query or mutate production primary data directly. Keep metric definitions in Spine KPI contracts. |
| Accounting and spend | **Zoho Books + Zoho Expense** | Custom official-API connector; accounting-led invoices first where appropriate | India-oriented accounting, invoicing, expenses, and close. Finance confirms tax and statutory treatment. |
| Payment and subscription collection | **One provider initially: Razorpay for India-first sales; otherwise Stripe Billing for global sales** | Provider-neutral billing adapter, signed webhooks, idempotency, entitlement projection, reconciliation | Do not launch both now. Add Metronome only for proven complex usage/rating needs. Keep measured, rated, invoiced, collected, entitled, and reconciled separate. |
| Identity | **One Auth + configured tenant IdP; current Clerk bridge where selected** | JWKS/OIDC, tenant and workspace membership, scoped service principals | Internal IdP and customer-facing One Auth remain separate concerns. No unverified principal receives authority. |
| Secrets | **Infisical** | Existing secret mappings and environment-specific aliases | Store references only in connector definitions. Rotation and access require evidence. |
| Runtime and edge | **DigitalOcean + Cloudflare** | Official APIs and deployment contracts; choose one runtime per environment | DigitalOcean is compute; Composio is integration/OAuth, not compute. Cloudflare provides edge/security where selected. |
| Integration and OAuth broker | **Composio, selectively** | Existing managed-OAuth provisioning route | Use for supported commodity connectors. High-control or unsupported providers use custom Spine connectors. |
| Engineering observability | **Sentry + current Spine observability contracts** | Official API/webhooks; retain provider-native logs initially | Add a wider Grafana stack only when cross-service operations justify another system. |
| Transactional email | **Postmark** | Official API/webhooks; custom connector | Product receipts, invitations, and alerts. Keep campaign email inside HubSpot. |
| Contracts and signatures | **Zoho Sign** | Official API; Drive for signed-document evidence | Phase-two system. Signature, obligations, and renewals require human legal review. |
| People operations | **Zoho People** | Official API; segregated HR data boundary | Add when hiring begins. Do not expose employee-sensitive records to organization-wide agents. |
| AI hosts | Kimi, plus customer-selected hosts | Authenticated public Spine MCP or SDK/API | Validate each host's current remote-MCP and authorization support during onboarding. No host receives internal Continuity Bridge tools. |

### Deliberately deferred

- A second CRM, support desk, project tracker, accounting ledger, payment processor, data warehouse, or campaign platform.
- A generic community MCP server for billing, identity, secrets, HR, tenant administration, or production writes.
- Fivetran/Airbyte-style duplicate ETL while connector volume is modest; the existing loader/normalizer path is sufficient.
- Chargebee, Paddle, Metronome, or another billing layer until measured commercial complexity requires it.
- A separate CDP. Canonical customer/account context and KPI contracts come first.
- Apollo/Sales Navigator and outbound automation until the ICP, consent rules, and review process are established.

## 4. Connector route policy

| Route | Use when | Required controls |
|---|---|---|
| **Custom Spine connector over official APIs** | High-value objects, custom normalization, independent readback, unsupported provider, or provider-specific lifecycle is required | Versioned schemas, scoped OAuth, idempotency, cursor/checkpoint handling, rate limits, retries, backfill reconciliation, provider readback, and owner. |
| **Composio-managed integration/OAuth** | The provider and required objects are supported and commodity integration speed matters | Verify exact object and operation support, tenant binding, subject type, callback, token custody, scope, error behavior, and independent provider evidence. |
| **Official provider MCP server** | A current official server supports the required read or bounded action and its authorization model fits | Pin version, verify publisher and transport, review scopes, test failure paths, record tool annotations, and place it behind Spine policy. Official status does not make it suitable for every operation. |
| **Community/third-party MCP server** | Only after artifact-specific review establishes publisher, source, maintenance, compatibility, and security posture | Sandbox, source review, SBOM, checksum/signature, least privilege, egress controls, explicit approval, rollback. Never use for high-risk production writes by default. |
| **Native webhook/event connector** | Provider supports authoritative change events | Signature verification, replay protection, event ID dedupe, order-independent processing, quarantine, and periodic full reconciliation. |

## 5. Department-by-department connector and tool map

“Read” means authorized read only. “Proposal” means a reviewable change artifact; it never means execution. Every write requires independent provider readback.

| Department / Workbench domain | Authoritative systems | Connector, plugin, and permitted MCP operations | KPI contracts and proof of success |
|---|---|---|---|
| **Founder / Executive** | HubSpot, Zoho Books, Jira, Notion, PostHog, Metabase | Cross-domain read through `get_business_context`, goals, KPIs, signals, decisions, and evidence. `prepare_action` only for a named decision or assignment. | Exit ARR/MRR, verified activation, evaluation conversion, gross margin, cash/spend envelope, launch-gate status, overdue strategic commitments. |
| **Book of Records** | Notion, GitHub, Jira, Zoho Sign, Spine decision register | Decision/commitment/evidence ingestion. Propose decision records and commitment closure; no autonomous rewriting of institutional history. | Evidence coverage, decision closure, overdue commitments, missing readback, unreviewed context-to-truth promotions. |
| **Business Intelligence** | Current datastore read replica, PostHog, Zoho Books, HubSpot, Metabase | Read-only metric catalog and certified projections. Propose metric-definition changes through schema review; never mutate production metrics directly. | Metric freshness, certified coverage, lineage completeness, reconciliation differences, ARR/NRR/CAC/payback/activation by cohort. |
| **Sales** | **HubSpot internally**; Gmail, Calendar, Slack | Read accounts, contacts, opportunities, activities, stakeholders. Propose tasks, notes, meeting follow-ups, and stage evidence; stage changes require owner confirmation. | First meetings, qualified opportunities, stage conversion, pipeline movement, sales cycle, forecast accuracy, evaluation entry, signed agreements. |
| **Revenue Operations** | HubSpot, payment provider, Zoho Books, PostHog | CRM/billing/entitlement reconciliation reads. Propose routing, dedupe, hygiene, and attribution corrections; no automatic entitlement or invoice mutation. | Stage hygiene, routing SLA, attribution coverage, ARR bridge, entitlement mismatches, funnel conversion, reconciliation exceptions. |
| **Marketing** | HubSpot, Canva, current website, Search Console, PostHog, Notion | Read campaign, content, audience, and performance records. Propose briefs, assets, UTM conventions, and publication packages; no unattended campaign send or site publication. | Qualified pipeline, evaluations by campaign, CAC inputs, activation by source, approved-claim coverage, content cycle time. |
| **Campaigns** | Notion, Jira, Canva, HubSpot | Campaign calendar and launch-readiness ingestion. Propose launch checklists, owner assignments, and retrospective records. | Twelve-week milestone completion, evaluation outcomes, launch blockers, qualified conversion, reusable learning. |
| **Brand Store** | Canva, Google Drive, Notion, GitHub website repository | Asset/version/source ingestion. Propose asset review and GitHub publication pull requests; canonical copy changes require founder approval. | Approved-asset coverage, stale claims, review SLA, version provenance, publication readback. |
| **Account Success** | HubSpot or customer Salesforce, Zendesk, PostHog, Slack | Account 360 and success-plan reads. Propose success plans, health updates, QBR briefs, renewal tasks, and risk assignments. | Verified-active accounts, adoption, success-plan completion, renewal coverage, NRR/GRR, churn risks, expansion evidence. |
| **Customer Success** | HubSpot, Zendesk, PostHog, Notion | Lifecycle and outcome reads. Propose onboarding tasks, outcome evidence, lifecycle transitions, and customer commitments. | Time to first verified KPI, onboarding activation, outcome attainment, renewal risk, customer engagement, advocacy readiness. |
| **Technical Account Success** | Customer CRM, Zendesk, GitHub, connector telemetry, provider APIs | Integration-health, architecture-review, schema, evidence, and readback reads. Propose connector fixes and certification packages; provider writes stay governed. | Time to verified KPI, sync freshness, schema coverage, provider readback, integration blockers, reconciliation rate, certification readiness. |
| **Support** | Zendesk, Slack, Notion, Sentry | Ticket/SLA/escalation/resolution reads. Propose ticket responses, linked incidents, priority changes, and resolution articles. | First-response time, resolution time, SLA attainment, escalation age, repeat-issue rate, verified resolution readback. |
| **Product** | Jira, GitHub, PostHog, Notion | Discovery, roadmap, issue, release, and adoption reads. Propose issues, experiment briefs, roadmap updates, and release evidence. | Discovery-to-delivery time, activation by feature, roadmap confidence, adoption, experiment outcomes, escaped defects. |
| **Engineering** | GitHub, Jira, Sentry, Cloudflare, DigitalOcean, Infisical | Repository, CI, incident, deployment, health, and vulnerability reads. Propose pull requests, incident records, rollback packages, and runbook updates. | Lead time, deployment frequency, change failure rate, MTTR, SLO compliance, release evidence, vulnerabilities, readback coverage. |
| **Operations** | Jira, Notion, Slack, Zoho Expense | Process, capacity, handoff, vendor, and exception reads. Propose queue routing, capacity adjustments, process changes, and vendor reviews. | Process SLA, open exceptions, capacity constraints, handoff completion, delivery margin, process improvement closure. |
| **Ops / Request Fulfilment** | Slack, Jira, One Auth, Infisical, Notion | Request-catalog and provisioning-evidence reads. Propose access, workspace, and service requests; no autonomous privilege or secret grant. | Request turnaround, untriaged age, failed provisioning, approval evidence, access-review completion, verified revocation. |
| **Knowledge Management** | Notion, Google Drive, GitHub, Slack | Source/freshness/ownership/review reads. Propose article updates, stale-claim assignments, and knowledge-promotion reviews. | Freshness, source coverage, review SLA, missing owners, reuse, rejected or unreviewed AI-generated content. |
| **Finance** | Zoho Books, one payment provider, Zoho Expense, bank evidence, HubSpot | Read subscriptions, invoices, usage, payments, expenses, and settlements. Propose invoice adjustments, dunning review, entitlement reconciliation, and close sign-off; no automatic refund or entitlement mutation. | ARR/MRR, recognized revenue, collections, cash, spend, gross margin, CAC payback, NRR, billing/entitlement reconciliation, close readiness. |
| **People / HR — proposed extension** | Zoho People, Google Calendar, Notion, Zoho Sign | Segregated employee, hiring, onboarding, leave, and review reads. Propose onboarding tasks and review reminders; sensitive records stay outside general organization context. | Hiring pipeline, onboarding completion, probation/review dates, headcount, capacity, policy acknowledgement. |
| **Legal / Compliance — proposed extension** | Zoho Sign, Google Drive, Notion, HubSpot | Contract/obligation/DPA/security-review reads. Propose contract reviews, obligation tasks, and renewal reminders; signature and legal acceptance stay human-only. | Contract cycle time, expiry/renewal exposure, open obligations, DPA coverage, security-review completion, evidence freshness. |
| **IT / Security — proposed extension** | One Auth, Infisical, Cloudflare, Sentry, device-management evidence | Identity, scope, secret-reference, policy, and incident reads. Propose containment and revocation packages; no general-purpose administration tool for agents. | MFA/SSO coverage, access reviews, secret rotation, critical vulnerabilities, incident MTTR, cross-tenant denials, audit completeness. |
| **Procurement / Vendor Management — proposed extension** | Zoho Expense, Zoho Books, Zoho Sign, Google Drive | Vendor, commitment, renewal, invoice, and approval reads. Propose purchase/renewal reviews and budget-exception assignments. | Committed spend, budget variance, renewal lead time, vendor review coverage, missing security or contract evidence. |
| **Partnerships — map to Sales/RevOps initially** | HubSpot, Notion, Slack, Zoho Sign | Partner, referral, agreement, and co-selling reads. Propose partner tasks and attribution reviews. | Partner-sourced pipeline, activated referrals, partner conversion, support ownership, agreement obligations. |

## 6. Suggested plugin and domain-pack packaging

These are proposed package boundaries, not current Marketplace listings.

| Package family | Contents | Initial packages |
|---|---|---|
| **Provider connector packages** | Manifest, auth model, scopes, loaders, webhooks, normalizers, schema mappings, readback probes, rate limits, failure recovery, tests, release evidence | `salesforce`, `hubspot`, `slack`, `notion`, `google-workspace`, `zendesk`, `github`, `jira`, `posthog`, `zoho-books`, selected payment provider |
| **Domain solution packs** | Canonical objects, KPI formulas, role views, skills, agent allowlists, acceptance fixtures, sample—not live—data, operating playbook | `account-success`, `technical-account-success`, `revops`, `finance-close`, `engineering-operations`, `marketing-gtm`, `knowledge-governance` |
| **Governance packs** | Proposal types, approval policy, evidence schema, readback adapter, reconciliation, audit projection, rollback | `governed-execution`, `identity-access`, `billing-entitlement`, `release-evidence`, `marketplace-review` |
| **Host and client packs** | Authenticated MCP client configuration, SDK contract, tenant onboarding, scoped examples, failure handling | Kimi Work, Workbench, customer frontend, additional customer-selected AI host after verification |
| **Skill packs** | Repeatable analysis and delivery procedures with explicit input/output and no hidden authority escalation | Existing ingestion, context, governance, release, customer-success, DealDesk, artifact-authoring, payment-analysis, and billing-operations skills |

A connector is not complete when its API client works. A domain pack is complete only when its KPI contracts, acceptance evidence, role permissions, and business readback are also verified.

## 7. MCP architecture required for the organization

### 7.1 Public discovery versus internal authority

The official MCP Registry is currently a **preview metadata repository** for publicly accessible servers. It hosts `server.json` metadata rather than code, supports namespace authentication, and expects downstream aggregators/marketplaces to curate it. It does not support private servers, does not certify runtime behavior, and delegates code-security scanning to package registries and downstream aggregators. Host applications are expected to consume downstream registries rather than consume the official registry directly.

**Decision:** use the official registry only as an upstream discovery input. Spine Marketplace remains the operational registry and allowlist.

Sources:
- https://modelcontextprotocol.io/registry/about
- https://modelcontextprotocol.io/registry/moderation-policy

### 7.2 Spine Marketplace / curated registry

Keep and strengthen the existing registry with two distinct records:

**Listing record**
- Provider, connector/plugin ID, exact version, publisher, artifact checksum/signature, and source repository.
- Transport: custom connector, managed integration, native MCP, or direct adapter.
- Tool schemas, annotations, risk classification, data classes, objects, read/write behavior, and expected readback.
- OAuth subject type, required scopes, token custody, residency, retention, and deletion behavior.
- Supported runtime profiles, dependencies, rate limits, timeout, concurrency, and health checks.
- Evidence state, owner, release notes, known limitations, SBOM, rollout, and rollback package.

**Tenant installation/binding record**
- Tenant, workspace, listing ID/version, binding ID, subject, installation state, approved scopes, and credential reference.
- Discovery, installation, OAuth grant, binding, health, authorization, activation, execution, and reconciliation as separate states.
- Frozen plan hash, approver, execution receipt, independent readback, reconciliation state, last observation, and revocation evidence.

The registry must never publish a listing or activate an installation merely because an upstream registry contains metadata.

### 7.3 Public Spine MCP connector

Preserve the current 29-tool authenticated semantic contract. Expand by business capability only when a department's KPI and evidence contract exists. Do not expose provider-specific unlimited APIs through the public connector.

Recommended public tool groups:

1. **Context and continuity:** current focus, entity detail, related work, history, commitments, decisions, permitted memory.
2. **Organization performance:** goals, KPIs, signals, business context, change impact, evidence.
3. **Preparation:** Twin inquiry/assignment, prepared work, available actions, action preparation, action-plan retrieval.
4. **Governed change:** approval only for an actor with explicit approval authority; consented source submission for review; execution through a separate service with readback.
5. **Domain reads:** account, support, integration, finance, delivery, and knowledge projections with tenant and role filters.

Provider credentials and internal Continuity Bridge aliases remain outside the public surface. Tool annotations are advisory, not a security boundary; server-side policy makes the final authorization decision.

### 7.4 MCP pool topology

The current `services/mcp-pool` is declaration-only. Implement the data plane before claiming tenant-scoped pool functionality.

Use **one control plane and risk-separated execution pools**, not one unpartitioned pool for everything:

| Pool | Purpose | Default posture |
|---|---|---|
| **Discovery/read pool** | Public metadata, low-risk reads, catalog and documentation queries | Read-only, restricted egress, no provider write scopes, shared only where data classification permits. |
| **Business read pool** | CRM, support, product, finance, and knowledge reads | Tenant/workspace-scoped credentials and cache, field-level filtering, per-tenant quotas, no write scopes. |
| **Governed-action pool** | Low-risk provider changes after an approved frozen plan | Proposal-only entry, idempotency key, approval verification, bounded timeout, independent readback, reconciliation, and replay protection. |
| **High-risk isolated workers** | Billing, entitlement, identity, secrets, tenant administration, production deployment | Separate worker and credentials per tenant/environment; no general agent access; named approver; full evidence and break-glass policy. |

Required pool controls:

- Tenant/workspace identity derived from verified One Auth claims, not client-supplied labels.
- OAuth audience validation and no token passthrough. Per-client consent before third-party authorization.
- Least-privilege progressive scopes, exact redirect validation, CSRF/state protection, and revocation checks.
- Egress allowlists, HTTPS, private/reserved IP blocking, redirect validation, and SSRF/DNS-rebinding defenses.
- Sandboxing for any local or third-party server, pinned versions, SBOM, signature/checksum verification, and explicit installation consent.
- Per-tenant concurrency, rate limits, queue backpressure, circuit breakers, timeouts, retries, dead-letter handling, and idempotency.
- No secrets in logs, prompts, tool arguments, traces, or receipts. Secret references only.
- Invocation receipts, correlation IDs, provider responses, independent readback, reconciliation, and tenant-safe cancellation.
- Cache keys partitioned by tenant, workspace, principal, listing version, and authorization revision.

MCP security references:
- https://modelcontextprotocol.io/docs/2026-07-28/tutorials/security/security_best_practices
- https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/security-considerations

### 7.5 Verified official-provider MCP examples

Current official offerings can reduce implementation work, but they still require artifact-specific review before onboarding:

- **Salesforce Hosted MCP Servers** are GA. Salesforce documents managed hosting, OAuth/PKCE, existing user permissions, and a read-only `platform/sobject-reads` sandbox starting point. Use that read-only sandbox path before evaluating writes. https://developer.salesforce.com/blogs/2026/04/salesforce-hosted-mcp-servers-are-now-generally-available
- **Atlassian Rovo MCP** is a cloud-hosted OAuth 2.1 server for Jira, Confluence, JSM, Bitbucket, Loom, and related content. It supports reads and writes, so Jira issue changes still belong behind Spine proposal/readback controls. https://developer.atlassian.com/cloud/rovo-mcp/
- **Cloudflare API MCP** exposes managed OAuth and `search`, `execute`, `docs`, and `whoami` tools across a broad API. Restrict account, token, and tool scope; broad API coverage is not a reason to grant broad access. https://developers.cloudflare.com/agents/model-context-protocol/cloudflare/servers-for-cloudflare/
- **Supabase MCP** supports project scoping, feature-group restriction, and read-only mode. Its documentation explicitly treats elicitations as guardrails rather than proof of human review. Use project-scoped read-only connections for diagnostics and never expose developer-permission MCP directly to customers. https://supabase.com/docs/guides/ai-tools/mcp
- **Neon MCP** supports project, category, and Postgres-role scoping. Apply the narrowest project and role, keep production migrations out of general agent workflows, and inspect secret-return behavior before enabling tools. https://neon.tech/docs/ai/neon-mcp-server

Official availability is not evidence that a tool is connected or suitable for the organization's exact workflow. Provider MCP tools also remain interactive interfaces—not bulk-synchronization pipelines.

## 8. What not to put in MCP

Do not use MCP for:

- Initial CRM/back-office backfills or nightly high-volume replication.
- Slack/Notion/Google Drive compliance archives.
- Continuous event streaming, queue backpressure, or large file transfer.
- Data warehouse builds and transformations.
- Unbounded SQL, unrestricted provider API passthrough, secret retrieval, or tenant-admin impersonation.
- Automatic payment capture, refunds, entitlement grants, production deployment, or privilege escalation without a frozen approval and readback.

Use loaders, queues, webhooks, scheduled workers, object storage, and normalizers for those workloads. Expose the resulting verified projections and bounded actions through MCP afterward.

## 9. Implementation gaps to close before scale

Repository review found these explicit gaps; they should remain visible in the Work dashboard and release gates:

- **MCP pool:** `services/mcp-pool` is declaration-only and does not yet provision or orchestrate isolated tenant workers.
- **Spine Fabric service:** `services/spine-fabric` currently returns sample records; it is not a production canonical ledger.
- **One Auth service:** `services/one-auth` is a discovery proxy. Production identity depends on the configured external issuer and verified runtime membership.
- **Composio:** provisioning declarations exist, but managed OAuth callbacks and tenant bindings are unobserved.
- **Marketplace catalog:** compiled discovery can contain many listings without proving installability. Catalog quantity is not functional coverage or release evidence.
- **Billing:** `services/payment-gateway`, billing UI/routes, and billing migrations are local uncommitted work. Do not present payment activation, entitlement mutation, or collection as complete.
- **Production provider proof:** real tenant-owned OAuth and an independent live-provider write/readback remain configuration and evidence gates.

## 10. Rollout plan

### Phase 0 — Canonical ownership and scope freeze (Weeks 1–2)

**Actions**
- Approve the internal stack: HubSpot, Zendesk, Slack, Google Workspace, Notion, GitHub, Jira, Canva, PostHog, Zoho Books, and one payment route.
- Inventory actual current applications, owners, plans, data classes, regions, volumes, and existing OAuth grants. Mark unknowns; do not buy replacements automatically.
- Define the first objects, fields, KPI formulas, retention rules, residency requirements, and tenant mappings.
- Configure production One Auth and Infisical mappings; validate deny-by-default behavior.
- Create the connector manifest, domain-pack schema, review checklist, and evidence register.

**Exit evidence**
- Signed application/owner register and data-classification matrix.
- Approved object/scope/KPI contracts and canonical ownership rules.
- No secrets in repository, listings, prompts, or logs.

### Phase 1 — Read-only Customer Zero (Weeks 2–4)

**Actions**
- Connect HubSpot internally and Salesforce in a read-only enterprise sandbox evaluation.
- Add Slack, Notion, Google Drive, and Zendesk read-only routes using managed OAuth where suitable and custom loaders where normalization/readback control is required.
- Add GitHub read-only ingestion for repositories, pull requests, workflows, releases, and vulnerabilities.
- Run bounded backfills through loaders, normalize into Fabric with provenance, deduplicate, and independently reconcile counts and samples.
- Publish the first Account 360, Integration Health, Source Coverage, Support Queue, and Engineering Evidence views.

**Exit evidence**
- Tenant-scoped read success with exact scopes and no write permissions.
- Source-to-Fabric count reconciliation and duplicate report.
- Freshness and lineage visible for every required object.
- Cross-tenant and revoked-token denial tests pass.

### Phase 2 — Delivery, product, and operating KPIs (Weeks 4–6)

**Actions**
- Add Jira through the official Rovo MCP evaluation or official APIs, keeping issue changes proposal-only.
- Instrument PostHog using the verified activation event taxonomy; do not import undefined events merely to increase volume.
- Add Sentry and deployment evidence, Canva asset registration, and Metabase over a read replica.
- Implement activation, time-to-first-verified-KPI, evaluation conversion, integration health, delivery effort, and support KPI contracts.

**Exit evidence**
- The same authorized KPI appears consistently in Workbench, Metabase, and authorized MCP/API reads.
- KPI owner, formula, source, freshness, and cohort rules are documented.
- Sample and actual observations are visibly distinct.

### Phase 3 — Finance and entitlement shadow mode (Weeks 6–8)

**Actions**
- Connect Zoho Books and the selected payment provider without enabling charges or entitlement mutations.
- Implement canonical measured, rated, invoiced, collected, entitled, and reconciled states.
- Verify signed webhooks, idempotency, event ordering, late/duplicate events, credits, cancellations, proration, dunning, and settlement readback in sandbox.
- Reconcile customer, contract, subscription, invoice, payment, entitlement, accounting, and usage records.

**Exit evidence**
- Zero unexplained reconciliation differences in the tested sandbox scenarios.
- No direct checkout-to-entitlement path.
- Finance approves the close checklist and billing readback before live collection.

### Phase 4 — Low-risk governed actions and package release (Weeks 8–12)

**Actions**
- Enable three low-risk actions only: create a CRM note/task, create/update a Jira issue, and add a Zendesk internal comment.
- Require frozen plan, named human approval, idempotency, provider execution, independent readback, and reconciliation for every action.
- Implement rollback and revocation drills.
- Package the verified connectors and domain packs with exact versions, checksums, SBOM, release notes, limitations, and rollback instructions.

**Exit evidence**
- 100% of actions have linked proposal, approval, receipt, provider readback, and reconciliation.
- Mismatches prevent canonical success and open an exception.
- Only evidence-backed packages become eligible for the intended runtime profile.

### Phase 5 — Department expansion and high-risk isolation (After repeatable proof)

**Actions**
- Add People, Legal/Compliance, Procurement, and Partnership packs based on actual hiring and operating needs.
- Implement high-risk isolated workers for billing, identity, secrets, and deployment; do not expand a shared general-purpose pool.
- Add additional customer-specific CRM, Microsoft 365, Intercom, or other connectors only when a real tenant requires them.
- Evaluate Metronome, a second payment provider, a warehouse/dbt layer, and additional AI hosts only from measured demand.

**Exit evidence**
- Department owner accepts the business outcome, not just connector health.
- High-risk workers pass tenant isolation, revocation, approval, replay, and recovery tests.
- Runtime cost, support burden, delivery margin, and failure rates remain within approved envelopes.

## 11. Definition of done for every connector or plugin

A connector/plugin is not eligible for production merely because a health endpoint or API request succeeds. Require all of the following:

1. **Identity:** exact provider, artifact, version, publisher, source, checksum/signature, owner, and rollback target.
2. **Compatibility:** runtime, workspace, API, schema, dependency, and host-client requirements verified.
3. **Access:** minimum scopes, OAuth subject, audience, token custody, consent, redirect, revocation, and secret references reviewed.
4. **Data contract:** required objects/fields, direction, classification, retention, deletion, residency, and tenant mapping approved.
5. **Synchronization:** backfill reconciliation, cursor/checkpoint recovery, dedupe, webhook replay defense, rate limits, timeout, backoff, and dead-letter behavior tested.
6. **Observability:** freshness, health, errors, lag, correlation IDs, invocation receipts, and tenant-safe logs visible without secrets.
7. **KPI contract:** formula, owner, source, cadence, cohort, lineage, and business acceptance defined.
8. **Governed actions:** immutable plan, approval, idempotency, execution receipt, independent readback, and reconciliation proven for each enabled operation.
9. **Negative paths:** revoked token, insufficient scope, provider outage, rate limit, duplicate event, out-of-order event, cancellation, and rollback tested.
10. **Isolation:** cross-tenant reads/writes denied; caches and cancellation remain tenant-safe.
11. **Release evidence:** tests, SBOM, known limitations, release notes, support owner, rollout, and rollback packaged.
12. **Business readback:** the department owner verifies the resulting KPI or workflow outcome in the destination surface.

## 12. First ten production-proof outcomes

Use these as the initial functionality scorecard rather than counting installed connectors:

1. One authorized Account 360 reconciles to the CRM without duplicates.
2. One customer KPI is computed once and rendered identically in Workbench and the customer-selected frontend.
3. One support queue reflects Zendesk with SLA and evidence lineage.
4. One engineering release view reconciles GitHub workflow, deployment, and readback evidence.
5. One activation cohort is visible in PostHog and the organization's KPI register without calling login activation.
6. One monthly close reconciles contract, invoice, collection, accounting, and entitlement in sandbox.
7. One CRM task, one Jira issue, and one Zendesk internal comment complete the full governed-action loop.
8. One revoked authorization stops subsequent reads and actions without stale entitlement.
9. One connector rollback restores the approved prior version and verifies its readback.
10. One external tenant completes discovery → installation → authorization → activation → execution → independent readback → reconciliation without cross-tenant access.

## 13. Final recommendation

Build the organization around **12 capability groups**, not dozens of disconnected tools:

1. One Auth and tenant identity.
2. Infisical secrets.
3. HubSpot internal GTM plus Salesforce enterprise reference.
4. Zendesk support.
5. Slack and Google Workspace collaboration.
6. Notion knowledge.
7. GitHub and Jira delivery.
8. Canva brand assets.
9. PostHog product signals and Metabase certified reporting.
10. DigitalOcean, Cloudflare, Sentry, and existing observability.
11. Zoho Books/Expense and one initial payment provider.
12. Curated Spine Marketplace, public Spine MCP, and risk-separated MCP execution pools.

This gives every department a system of record, measurable KPI contracts, and a controlled path to action while preserving the central principle: **normalize once, render anywhere; evidence before availability; approval before execution.**
