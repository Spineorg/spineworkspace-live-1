# Base repository gaps and imports — 2026-12-17

Compared the original `SpineInnovTech/spineworkspace-live` GitHub `main` at `85430ae24b3fa59634b4898482e54d6cb0382da8` with the consolidated branch at `f4f636c`. The checked-out base worktree is older than this pinned revision. The comparison used tracked Git trees.

## Imported into the consolidated Platform API

- **Organization schema — `/api/v1/onboarding/schema`.** Recovered the base Gateway's Schema AI relay. Platform verifies current One Auth membership first; the tenant authority supplies its primary workspace, so members from different authorized workspaces can read the same organization schema. Bootstrap is an explicit owner, admin or founder operation. The Platform route does not accept browser-submitted schema definitions or propagation instructions.
- **Data quality — `GET /api/v1/data-quality`.** Recovered the Gateway relay for canonical intake and record counts from the existing Pipeline service. A caller's expected workspace must match the verified scope. Unavailable or wrong-scope evidence returns an error rather than zero-valued metrics.
- **Pipeline readback — `GET /api/v1/pipeline-console` and its runs and workflow subroutes.** Recovered the reader for normalization checkpoints and workflows. The requested run ID must match the returned run. These routes do not forward workflow mutations or treat a processed checkpoint as independent provider readback.

The Platform API factory accepts Schema AI and Pipeline bindings, the Schema AI internal token, Pipeline service secret, the primary-workspace resolver, and the shared current-membership adapter. The default Node boot has no live adapters registered for these routes and fails closed.

## What the comparison found

- **Schema and normalization:** The base Schema AI normalizer, KPI evaluator and projection coverage evaluator already match the consolidated copies. The consolidated schema journal also preserves extensions and ownership across revisions. Wholesale replacement would remove that fix.
- **Bridge evidence:** The canonical Pipeline data-quality reader and MCP continuity bridge already match the base copies. The missing part was the scoped API relay. Live host discovery, CRM and billing ingestion, deterministic KPI activation and role projection still require end-to-end evidence.
- **Tenant lifecycle:** The base has first-organization provisioning, invitation and membership code in `services/gateway` and `services/tenants`. These paths depend on the legacy D1 tenant tables and Neon Auth session boundary. Their transactional behavior is useful source material; the running Clerk/One Auth and Neon membership owner must be connected without introducing a second tenant authority or inferring primary workspace from request data.
- **Older application stack:** Next.js onboarding and console pages, MFE packages and standalone Agentic Home/Workbench variants implement a different application arrangement. Reuse their API behavior in the current Platform or portable Workspace; do not import those shells as parallel entry points.
- **Governed execution and memory:** Source modules and tests exist. Production authority, independent readback, reconciliation and revocation are runtime proof gaps, not missing source to copy.

## Verification

Local Platform route tests cover current membership, privileged bootstrap, secondary-workspace schema readback through a server-owned primary resolver, stale scope, foreign readback rejection, and write denial on Pipeline Console. The existing Pipeline tests cover the evidence producers.

A separate local run used a signed fixture token, the Platform router, the actual Schema AI Worker handler and the SQLite version table. The owner bootstrapped v1, a CRM mapping fixture advanced it to v2, a member in a secondary workspace read v2 from the organization's primary schema journal, and a foreign tenant was denied. These local bindings do not imply live deployment or canonical provider ingestion.

## Shared UI & Shell packages imported into `integrate/unified-monorepo-layout-20261217`

From the same pinned base revision (`85430ae24b3fa59634b4898482e54d6cb0382da8`):

- **`packages/design-system` (`@spineworkspace/design-system`)**: Tailwind + Radix primitives, `--iw-*` foundation tokens, Twin grammar, and subpath exports (`./primitives`, `./styles.css`, `./components/ui/*`, `./core/status`, `./twin/*`). Zero internal workspace dependencies and zero legacy CSS-in-JS.
- **`packages/app-shell` (`@spineworkspace/app-shell`)**: Stateless shared application shell component (`AppShell`) and tests. Zero internal workspace dependencies.
- **Unblocked workspace apps:** Importing these two packages satisfied the last missing workspace dependencies for `apps/admin` and `apps/agentic-home` (`@spineworkspace/operator-auth` and `@spineworkspace/config` were already present), allowing both apps to be re-attached in `pnpm-workspace.yaml`.
- **Intentionally NOT imported from base:** Legacy MFE packages (`auth-connectors-mfe`, `auth-onboarding-mfe`, `platform-mfe`, `domain-shells`, `knowledge-bank-ui`, `one-access-ui`), superseded `descope-mcp` (replaced by Clerk/One Auth), and overlapping legacy services (`services/admin`, `services/context`, `services/core-engine`, `services/spine`, `services/twin-local`, `services/workbench`) that duplicate recovered owners in the 47-service estate.
