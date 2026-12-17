# Superseded implementation register — 2026-12-14

| Superseded implementation | Replacement and rationale |
|---|---|
| Standalone `apps/workbench` | `packages/workbench-ui` plus `apps/platform/src/workbench`. One portable implementation now serves embedded and host-neutral consumption. |
| Standalone Next.js Admin | `apps/platform/src/admin`. The recovered surface model is adapted to the existing Vite shell, hash router and Platform APIs. |
| Standalone Next.js Agentic Home | Existing Platform Twin and Workbench surfaces. The older page is a placeholder with no unique business logic worth copying. |
| Standalone Service Management preview | Platform Service Management surface. The rollback is preserved as historical preview evidence, not a second backend. |
| `@spineworkspace/design-system`, `operator-auth`, and `app-shell` dependencies | Existing Platform `flow/ui.tsx` primitives and current authority adapters. Those packages were not present in any recoverable source and must not be fabricated. |
| MySQL as the new schema target | Neon PostgreSQL is the declared canonical business-truth target. MySQL migrations remain frozen historical references and are not silently rerun. |
| Bitbucket-primary release flow | GitHub `Spineorg/spineworkspace-live-1` and GitHub Actions are the release authority. Lockfile maintenance opens reviewable PRs only. |
| Older application-only `main` snapshots | Current canonical baseline plus recovery changes. Later Docs, portable Workbench, infrastructure and Decision Center changes are preserved rather than reverted. |

Superseded sources remain recovery evidence. They are not deleted or rewritten as if they were current authority.
