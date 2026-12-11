---
name: spine-release
description: Build, test, package, and deploy Spine Workspace through governed development, Customer Zero, and external release flows. Use for monorepo changes, CI, deployment plans, runtime targets, release evidence, SBOMs, rollbacks, or clean-checkout verification.
---

# Spine release

## Workflow

1. Inspect repository status and preserve unrelated uncommitted work.
2. Identify affected applications, packages, services, migrations, contracts, and release artifacts.
3. Run focused checks first, then the relevant monorepo build and test suites. For agent changes, build `@spineworkspace/agents`, run its registry/runner tests, and check `.agents/skills/index.json` with `node tools/sync-skills.mjs --check`.
4. Verify clean-checkout behavior, secret hygiene, migration safety, and runtime configuration requirements.
5. Generate or check release evidence and SBOM drift when a release-affecting contract changes; agent registry and MCP contract changes affect release checksums.
6. Treat deployment and rollback as governed plans with explicit approval and independent readback.

## Boundaries

Never commit `.env` files, credentials, build output, or unrelated user changes. Do not equate a successful build, dry-run, or deployment response with a live reconciled release. Record checks actually run and remaining configuration requirements.
