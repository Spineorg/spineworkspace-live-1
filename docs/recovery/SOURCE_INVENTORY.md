# Canonical source inventory — 2026-12-14

## Authority and baseline

- Canonical repository: `Spineorg/spineworkspace-live-1`.
- Reviewed baseline commit: `201e18cc2859ebc087c0131ffc6d3e8eab069844`.
- Release authority: GitHub and GitHub Actions. Earlier Bitbucket destination work is not the active direction.
- Current recovery changes are additional working-tree changes and do not have a new commit SHA yet.

## Canonical implementation

| Area | Verified inventory |
|---|---|
| Applications | `apps/marketing`, `apps/platform`, `apps/docs` — exactly three deployables |
| Portable Workbench | `packages/workbench-ui`, produced from the Platform Workbench implementation |
| Services | 21 named services plus `services/shared` |
| Packages | 35 shared packages |
| Domain Workbenches | 21 directories under `packages/workbenches/src` |
| Public MCP | 29 ratified public tools, enforced by `services/mcp-connector/src/registry.ts` |
| Migrations | 115+ SQL migration and related files; MySQL files are frozen historical references |
| Architecture decisions | 20 register entries, including accepted and superseded history |
| Founder requirements | 16 requirement records with implementation, binding, test and evidence linkage |

## Recovery pool actually used

| Source | Use |
|---|---|
| Current public canonical repository | Authoritative implementation and latest decisions |
| Preserved unified application at `archive/backups/app-before-d9a-rollback-20261214` | Capability comparison only; no wholesale overwrite |
| Archived Next.js overlay | Admin surface model and presentation recovery, adapted to the Vite Platform shell |
| Standalone Service Management rollback `d9a544827da2` | Preserved as a separate historical preview, not the canonical Platform architecture |
| Earlier PR #6/#7 application stack | Knowledge, authority, governed execution and Workbench evidence retained in canonical |

## Verified before further recovery

- Full monorepo build passed with Node 22.24.0 and pnpm 9.15.9.
- Full root regression passed after repairing the archive checkout and Git index.
- Production artifacts exist for Platform, Docs, and portable Workbench.
- The public 29-tool contract is unchanged.

## Newly recovered in this increment

- Platform Admin overview at `apps/platform/src/admin/AdminOverviewPage.tsx`, using the existing service, environment and Decision Center APIs.
- Admin navigation at `apps/platform/src/admin/ConsoleNav.tsx` and registration at `apps/platform/src/admin/registry.ts`.
- Recovered payload model and renderer at `apps/platform/src/admin/types.ts` and `apps/platform/src/admin/SurfaceView.tsx`.
- Requirement register and computed evidence validation.
- Reviewable lockfile-maintenance workflow prepared locally, with publication pending Actions/workflow permission.

No additional repository, application, backend, intelligence runtime, or MCP tool was introduced.
