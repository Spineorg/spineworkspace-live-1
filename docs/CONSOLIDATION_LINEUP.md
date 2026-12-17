# Consolidation lineup — all sessions merged in timestamp order

This repository is the combined codebase from every Kimi coding session plus the repository's own history. This document records what was merged, in what order, and from where. All times are IST (+05:30).

For the same work arranged by architecture layer, bottom to top, see [`docs/LINEUP.md`](LINEUP.md).

## Sources

| Source | What it gave |
|---|---|
| `SpineInnovTech/spineworkspace-live-1` history | 17 commits from Dec 11 02:17 to 09:10 (the base below) |
| Kimi workspace export (`Kimi_Agent_Spine Workspace.zip`) | The latest state of this repository, with a modification time for every file |
| `SpineInnovTech/spineworkspace-live` (`main` at `85430ae`, Dec 10) | Origin of the 1,853 platform files merged in session 12 (byte-identical) |
| Kimi chat exports (marketing site, skills and billing, GTM and Customer Zero, Self-Organizing Workspace Design) | What each session was asked to do, used to name the commits |

The export has no git history. Each file exists only in its final version, so a file edited in several sessions appears in the **last** session that touched it. The intermediate commits are a timeline record. Only the final state was built and tested.

## Base: already on GitHub before the merge (Dec 11)

`9110d52` marketing, platform, workbench and microservices → runtime and release stack → DigitalOcean and Composio → Infisical secrets → deployment flows → cloud sandbox → contract fixes → project knowledge → Spine Network MCP runtime → enterprise developer modules → living organization memory → governed execution and ingestion → bindings and governed tool calling → `6150a88` governed agent skills and billing analysis → `9ecc167` billing integration batch 1/12 → `83bdd71` verified source batch 1.

Batch 1/12 published the `/services` route without its page, and batches 2–12 were never published. They are part of sessions 1–3 below.

## The sessions, in order

| # | Time (Dec 11) | Session | Files |
|---|---|---|---|
| 1 | 05:58–06:30 | Marketplace onboarding, the original Platform Services page (replacing the stopgap from PR #1), Home/Platform/Company pathways, 12-agent registry | 13 |
| 2 | 06:56–07:52 | Payment gateway (port 4108), Billing console and contracts, billing migrations, runtime bindings | 16 |
| 3 | 08:25–10:13 | Customer Zero activation, Razorpay-first billing provider, tenant-scoped memory, security test; removes the nested npm lockfiles | 63 |
| 4 | 10:46–11:30 | Multimodal Spine Fabric (package, service, migrations), infrastructure wiring, auth and secrets hardening | 26 |
| 5 | 13:02–13:27 | Mapping Studio foundation (Schema Builder, KPI Mapper) | 10 |
| 6 | 15:38–16:09 | Category-based mapping (traits and resource types), connector discovery, Atlassian bindings, Cursor cloud agents | 17 |
| 7 | 16:44 | Kimi Code cloud environment check | 1 |
| 8 | 17:45–18:00 | Kimi Code cloud docs, Docker Buildx cloud, Bitbucket Pipelines, Atlassian engineering, release evidence | 12 |
| 9 | 20:32–21:00 | Root build for hosted previews (`Dockerfile`, `index.html`, `tools/build-root.mjs`); `vite.config.cjs` replaces `vite.config.ts` | 4 |
| 10 | 21:55–21:57 | Consolidation audit: Google Cloud foundation, platform integration manifest, project knowledge | 9 |
| 11 | 22:25–23:09 | Service Management UI, models.dev delegation, Cloudflare panel | 29 |
| 12a | 23:00–00:59 | Platform import from `spineworkspace-live@85430ae`: capability, connectors, workbenches, intelligence, pipeline, knowledge, loader, SQL migrations and more | 1,853 |
| 12b | 23:48–01:29 | Wiring the import into this monorepo: package and tsconfig build settings, whitespace cleanup, code edits, root `package.json` and `pnpm-lock.yaml` | 171 |

After the sessions, these fixes:

- **Continuity build:** `services/continuity` imports `@spineworkspace/types` through shared source but did not declare it, which broke the build.
- **SBOM:** `tools/sbom.mjs` now skips `services/conformance` and `services/tenants`. These hold source fragments from the import, not packages. `release/sbom.json` is regenerated: 55 packages, matching the pnpm workspace.
- **Hidden configuration rebuilt.** The Kimi exporter drops every hidden file, in every export. These files were rebuilt from the tests that check them, `docs/CURSOR_CLOUD_AGENTS.md`, `docs/KIMI_CODE_CLOUD.md`, `docs/PROJECT_KNOWLEDGE.md` §21–22, the billing code, and the production Compose file:
  - `.cursor/environment.json`, `.cursor/Dockerfile`, `.cursor/docker-compose.yml`, `.cursor/cloud-build.sh`
  - `.kimi-code/config.toml`
  - the billing variables in `apps/platform/.env.example` and `infra/docker/.env.cloud-sandbox.example`
  - `infra/docker/.env.production.example`

  They are equivalent to Kimi's originals, not byte-identical. The pinned versions (`playwright@1.58.2`, `@moonshot-ai/kimi-code@2.10.0`) were confirmed on npm. The MinIO image tag was not verified. `.gitignore` now keeps `.env.*.example` templates tracked while still ignoring real `.env` files.
- **Release manifests refreshed.** The exported `release/*.json` were generated in session 8. They predate later package, model-route and GCP changes, and they held digests of the original hidden files. `tools/release.mjs` regenerated them, and `--check` passes.

## Verification of the combined codebase

- **Build:** `pnpm build` builds all 52 buildable packages.
- **Unit and service tests:**
  - Platform 108/108; payment gateway 6/6; Spine Fabric 8/8.
  - MCP connector 202 + 19; execution 2/2; all package tests 101/101.
  - Workbench build.
- **Repository tests:** contracts, deployment, sandbox, cloud sandbox, fixes, Atlassian, Cursor, Kimi Code, Buildx cloud and pipeline, GCP and security tests pass. The release check, SBOM and deploy check also pass.
- **Binding compiler:** it now takes its runtime gates from the Platform's own vendored evaluator (`apps/platform/contracts/marketplace-bindings/runtime-binding.mjs`), not from the marketplace's missing `lib/runtime-binding.mjs`. The platform router already uses that evaluator. Against the marketplace at `f280b53`, the compiler regenerates all four committed binding files byte for byte. `tools/checkout-marketplace.sh` checks out that pinned catalog, and both GitHub Actions and Bitbucket Pipelines now run it before the tests.

## Kept out of the codebase

These are in the export but are not part of this repository:

- `SpineWorkspace-Live/`: an unmodified partial clone of `spineworkspace-live`.
- `app/`, `app-standalone-backup/`, `websites/`: Kimi website previews (marketing prototype, operating dashboard).
- `spine-guide/`: a Google agents-cli starter agent.
- `google-cloud-runtime/`: the GCP runtime project. Its Terraform is already in `infra/gcp`.
- `customer-zero-qa/`, `spine_gtm_work/`, the pitch deck and its screenshots: QA evidence and GTM material.
- `agentic-home-activation-center-recommendations.md`: a recommendations note.

## Known gaps

1. **The platform-repo agent work (`2ef4a4f`) was never pushed.** `task/agent-skill-billing` on `spineworkspace-live` has no commits beyond `main`.
2. **`NirmalPrinceJ/spineworkspace-live-1` was not compared.** It could not be attached alongside this repository.
3. **Other hidden-file edits from Kimi, if any, are unknown.** The repository's existing hidden files (`.github/`, `.agents/`, `.replit`, other `.env.example` files) are kept as they were. Any changes Kimi made to them, such as skill updates under `.agents/`, cannot be recovered from the export.
