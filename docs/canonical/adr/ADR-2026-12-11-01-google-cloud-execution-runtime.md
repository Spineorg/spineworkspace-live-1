# ADR-2026-12-11-01: Google Cloud is the primary execution runtime; Cloudflare remains edge and control plane

**Status:** Amended by [ADR-2026-12-13-01](ADR-2026-12-13-01-cloudflare-first-runtime-github-authority.md): Cloudflare is the primary target runtime and GitHub is the release authority. The Google Cloud foundation remains in the tree as a dormant, opt-in option; source foundation only, production provisioning and cutover separately gated.
**Date:** 2026-12-11
**Decider:** Founder direction (2026-12-11): "Google Cloud is going to be the runtime for the project", clarified by the supplied target architecture: Google Cloud Platform is the primary execution runtime; Cloudflare remains edge and control plane; Neon PostgreSQL remains canonical business truth; customers do not need a Google Cloud account under the default managed SaaS model.
**Amends:** the provider-specific target-runtime portions of [ADR-2026-11-26-02](ADR-2026-11-26-02-development-hosting-authority-three-planes.md), [ADR-2026-10-08-03](ADR-2026-10-08-03-cloudflare-native-cicd-and-observability.md), [ADR-2026-09-04-18](ADR-2026-09-04-18-holistic-spine-cloudflare-native-platform-architecture.md), and [ADR-2026-09-03-04](ADR-2026-09-03-04-cloudflare-do-hybrid-infrastructure.md).
**Keeps:** provider-neutral product ontology; [ADR-2026-12-02-04](ADR-2026-12-02-04-one-auth-clerk-canonical.md) (Clerk is the canonical customer-facing identity provider; Neon Auth is transitional compatibility); One Auth / One Access; server-side tenant isolation; Capability Fabric and Governance separation; Hermes execution evidence and reconciliation; Neon PostgreSQL canonical business truth; Bitbucket release authority; manual governed production publication; [ADR-2026-12-06-01](ADR-2026-12-06-01-two-frontend-applications.md).
**Implementation:** `infra/gcp/` and `infra/gcp/terraform/`.

## Context

The repository's existing implementation and earlier ADRs made Cloudflare the primary hosting and
runtime substrate. The new direction is not a request to relabel the current deployment or move
every HTTP Worker. It allocates execution workloads to Google Cloud while retaining Cloudflare for
edge, networking, routing, security, and the control-plane surfaces that remain there.

The target execution estate includes connector and custom MCP execution, generated services,
code-generation execution, agents, Twin and workflow processing, heavy normalization, document and
browser workloads, scheduled jobs, and Hermes execution. Cloud Run services and jobs, Artifact
Registry, and Secret Manager form the initial substrate. Cloud Scheduler, Cloud Tasks, and Pub/Sub
are later workload-specific additions, not resources claimed by this change.

The current source contains Workers APIs and bindings, and its existing container definitions do
not prove that a service can run on Cloud Run. Infrastructure availability, image availability,
application portability, deployed acceptance, and production cutover are separate states.

## Decision

1. **Google Cloud is the primary target execution runtime.** Cloud Run is the default compute
   substrate for migrated containerized execution services and jobs. Artifact Registry stores
   approved images. Secret Manager stores runtime secret references and versions through the
   approved secret process. Cloud Logging, Monitoring, and Trace provide infrastructure telemetry.

2. **Cloudflare remains the edge and control plane.** It can continue serving retained frontends,
   request routing, security, One Auth integration, Gateway and MCP Gateway request surfaces, and
   lightweight edge APIs. An authenticated, authorized dispatch path is required before Cloudflare
   invokes a Google Cloud workload. This ADR does not create that path.

3. **Neon PostgreSQL remains canonical business truth.** Google Cloud is not the Spine and does not
   acquire business-state authority. D1, KV, R2, CouchDB, Redis, and other existing stores keep
   their currently approved roles unless a separate data decision changes them. A workload moving
   to Cloud Run must still replace or explicitly retain every provider binding through a reviewed
   adapter; no silent secondary canonical store is allowed.

4. **Consumption remains independent of infrastructure.** Spine Workspace, existing customer
   applications, and external AI hosts consume the Platform through published APIs, SDKs,
   contracts, and MCP. Customers need no Google Cloud account in the default Spine Managed model.
   Dedicated Runtime, BYOC, and External Runtime are future governed operating models and are not
   delivered by this foundation.

5. **Infrastructure identity never becomes product identity.** Google Cloud service accounts
   authorize infrastructure operations only. Clerk is the canonical customer-facing identity
   provider; Neon Auth is only the existing transitional compatibility path. This does not replace
   Neon PostgreSQL, which is a database rather than an identity provider. One Auth remains the
   Gateway capability and One Access remains authoritative for tenant, workspace, role, and
   capability authorization. Tenant and workspace resolution remains server-side, membership-based,
   and deny-by-default. A valid Google Cloud invocation cannot bypass product authorization.

6. **Execution governance survives runtime migration.** Capability Fabric contracts, Governance
   decisions, and Hermes execution boundaries remain separate. Consequential execution still
   requires applicable approval, execution evidence, independent verification/readback,
   reconciliation, and audit. Google Cloud telemetry is not business execution evidence.

7. **The initial source change is a bounded foundation.** It declares required APIs, an Artifact
   Registry repository, separate runtime and deployment identities, secret names without values,
   Bitbucket OIDC restricted to one workspace, repository, and branch, and optional Cloud Run
   services backed by explicit verified images. With no service images, no application service is
   declared. No anonymous invoker binding is created.

8. **Release authority is unchanged.** Bitbucket Pipelines remains canonical CI/CD. Source merge,
   build validation, infrastructure apply, application deployment, and production publication are
   separate actions. This ADR introduces no automatic production publisher and no long-lived
   service-account key.

9. **Deployment ownership changes only with evidence.** The existing deployment-ownership registry
   is not changed by this foundation. Google Cloud becomes a registered deployer or production
   primary for a platform unit only when that unit has a real target, environment, evidence,
   rollback path, and exactly one governed production primary.

10. **Runtime Manager is a product workstream, not a bootstrap side effect.** Registered runtimes,
    deployments, versions, health, provenance, usage, cost, quotas, environment views, and customer
    runtime models require authorized Platform contracts and acceptance. Terraform outputs are not
    a Runtime Manager implementation.

## Amendments to earlier infrastructure decisions

- ADR-2026-11-26-02's "one Cloudflare runtime" is replaced by the explicit edge/control versus
  execution split above. Its separation of development, hosting, and authority remains.
- ADR-2026-10-08-03's Cloudflare-primary infrastructure and observability mapping no longer governs
  migrated execution workloads. Its governed promotion, manual production boundary, and separation
  of infrastructure telemetry from business audit remain.
- ADR-2026-09-04-18's Cloudflare-native implementation mapping is no longer the target for migrated
  execution workloads. Its product-level ontology and provider-neutral Spine semantics remain.
- ADR-2026-09-03-04's earlier Cloudflare/DigitalOcean split is not the target execution model. Its
  warning not to expose internal stateful services directly and its distinction between product
  ontology and infrastructure remain.

Current Cloudflare production is not declared retired. Supersession applies to target architecture;
actual service retirement requires its own verified cutover and rollback record.

## First workload acceptance gate

A workload can be called Google Cloud-hosted only after its owning change proves:

1. deterministic image build and non-root HTTP or job start contract;
2. health, resource, concurrency, timeout, and failure behavior;
3. replacement or explicit retention of every Workers API and binding it uses;
4. authenticated edge-to-execution dispatch where applicable;
5. real One Auth, organization, workspace, and membership resolution;
6. denial of anonymous, wrong-tenant, wrong-workspace, and unauthorized execution attempts;
7. contract and adapter tests for affected stores, queues, objects, and service calls;
8. applicable approval, execution receipt, readback, reconciliation, and audit evidence;
9. deployed acceptance, a rollback target, and updated release/deployment evidence.

A green infrastructure plan, a pushed image, a Cloud Run URI, or an unauthenticated health response
is not completion of this gate.

## Consequences

**Positive**

- Execution workloads gain a container runtime without making customers operate cloud infrastructure.
- Cloudflare can remain where its edge model is useful while heavier execution moves deliberately.
- Separate runtime and deployment identities plus keyless, repository-scoped CI trust reduce standing
  credential exposure.
- Provider migration does not change product contracts, identity authority, or canonical truth.

**Costs and limits**

- Two infrastructure planes require authenticated dispatch, consistent telemetry correlation, and
  explicit failure handling. They must not create two business authorities.
- Every migrated workload needs real adaptation and evidence; the repository is not immediately
  portable as a whole.
- Remote state, project metadata, billing, IAM, networking, region, and quota review remain operator
  responsibilities before provisioning.
- Cloud Run jobs, scheduling, asynchronous dispatch, private networking, Runtime Manager, and
  customer deployment models require later changes.

## Explicit non-goals of the initial change

No Google Cloud resource is applied; no application is built or deployed; no production DNS is
changed; no database is migrated; no Cloudflare service is shut down; no secret value is copied;
no production deployment authority is granted to a development agent; and no live E2E or production
readiness is claimed.

## Amendment, 2026-12-12

Neon Auth is retired. Clerk is the only identity provider, for people and AI hosts alike (founder decision, 12 December 2026), so the "transitional compatibility path" for Neon Auth described above no longer applies.
