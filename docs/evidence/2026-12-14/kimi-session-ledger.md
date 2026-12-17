# Kimi session ledger: Spine Workspace, 12 Aug – 14 Dec 2026

> **Record type:** dated evidence, 2026-12-14. Produced by reconciling the Kimi conversation export with this repository's full history. It informs [ADR-2026-12-14-01](../../canonical/adr/ADR-2026-12-14-01-decisions-recovered-from-kimi-conversation.md); it does not by itself change any accepted decision.

**Purpose.** This ledger records what the Kimi conversation decided, learned, designed and built, stage by stage. It then checks each stage's output against the code in `Spineorg/spineworkspace-live-1`, so that each piece of work can be judged: whether it reached the canonical codebase as it was done, arrived later inside a bulk snapshot, or never arrived.

**Sources used**

| Source | What it gave |
|---|---|
| Kimi export *Self-Organizing Workspace Design* (14 Dec 05:24) | 284 turns (154 founder prompts), 12 Aug – 14 Dec 2026 |
| `Spineorg/spineworkspace-live-1`: all 22 remote branches, 284 commits | What actually landed, when, and how |
| Earlier Claude reconstruction (12 Dec), branch `claude/busy-turing-0o9rkv` | `docs/CONSOLIDATION_LINEUP.md`, built from one export (`Kimi_Agent_Spine Workspace.zip`) |

**Not yet compared:** the three local folders under `/Users/nirmal/Desktop/KIMI 1.0` and the local archives. No Mac folder was shared with this cloud session. Section 9 explains how to close that gap.

**Conventions**

- **Times are IST (+05:30).** Kimi's sandbox commits carry +08:00 timestamps, which are 2 h 30 min ahead of IST.
- **"Declared", "observed", "executed", "read back" and "reconciled"** keep the meanings set out in `AGENTS.md`.

---

## 1. The short answer

**No: the work did not reach the codebase stage by stage.** Of 40 traced deliverables:

| How the work reached `main` | Deliverables | What it means |
|---|---|---|
| Its own commit, at the time it was built | 22 | Inspectable history. The timing is right, though the 13:16–15:32 Dec 11 commits, the evening Service Management, schema and Google Cloud commits, and the 18:42 commit sat on a separate history until it was merged on 12 Dec. |
| Inside a root snapshot, with the intermediate history lost | 15 | `9110d52` (10 Dec) holds all of the 10 Dec work. `4f07369` (11 Dec) holds billing, the payment gateway, multimodal Fabric, Mapping Studio, the 12-agent registry and the Services page. |
| Partly published, the rest by snapshot | 1 | Marketplace publication arrived through "billing batch 1/12". Batches 2–12 were never published. |
| Landed a day late | 1 | The first ADK agent (built 11 Dec 15:58, on `main` from 12 Dec 18:42) |
| Not on `main` | 1 traced (PR #24) | Several other outputs never landed; see section 4. |

The repository has **three unrelated root commits**, meaning three separate starting histories:

| Root | Time (IST) | What it is |
|---|---|---|
| `9110d52` | 10 Dec 23:47 | Three-app monorepo |
| `4f07369` | 11 Dec 13:06 | "Restore category-driven Mapping Studio checkpoint" |
| `d5d2427` | 12 Dec 05:24 | Recovery snapshot |

They were joined afterwards by reconciliation merges:

- `c4e630d` "Reconcile consolidated platform with remote main" (12 Dec 19:12)
- `f046769` (12 Dec 22:06)
- `b460342` "Connect the already-imported recovery snapshot to main history" (13 Dec 16:49)

File counts show the jumps: 200 files in `9110d52`, 396 in `83bdd71`, 458 in `4f07369`, **2,490 in the `d5d2427` snapshot**, and 2,792 on `main` today.

---

## 2. Why the code fragmented: six causes, with evidence

**1. The preview loop broke on 10 Dec at 22:40.** It broke immediately after "Move this as project". Kimi's version service rejected the project folder and asked for the legacy website path: "no new preview version ID was created". From that point the founder lost the visual review that had kept each step honest.

- **It recurred.** The parallel marketing task on 11 Dec 04:45 could not save, the Service Management mirror hit it on 11 Dec 19:52, there were build timeouts on 13 Dec 00:42, and the "publishing issue" on 14 Dec 04:47 was never resolved.
- **The founder's diagnosis holds.** "Previews stopped" is the hinge of this whole history.

**2. Kimi's sandbox lost its `.git` folder between turns.**

- 11 Dec 13:00: "the environment has **again** removed Git metadata and dependencies between turns".
- 11 Dec 15:14: "the `.git` pointer missing again".
- Kimi restored the work as a fresh history. That is root `4f07369`, created six minutes later.
- Everything built locally between 04:48 and 13:00 was never pushed as separate commits, so it survives only inside that snapshot:
  - security checkpoint and multimodal Fabric (local `8120578`)
  - Mapping Studio
  - Razorpay billing
  - 12-agent registry

**3. GitHub write access came and went.**

- **Before 11 Dec 00:04:** every push failed with 403, so the 10 Dec local commits never reached GitHub individually. Lost from history: `6a89bac`, `9696970` (marketplace), `6d242e2`, `0b7828d`, `ff3c1af`. `9110d52` and `513c3ef` were preserved.
- **11 Dec 00:04–03:40:** pushes worked.
- **From 04:48:** 403 again; "billing batch 1/12" was the only billing batch published.
- **Workflow scope:** never granted, so `.github/workflows/*` and the lockfile-maintenance workflow never landed.

**4. Parallel Kimi tasks, each with its own workspace.** Their output was pasted from one chat into another:

- Marketing 2027 GTM site (turn 113)
- `agent-skill-billing` on the platform repository (turn 115)
- Replit VM commit `1a5c8e9`
- the first ADK agent (separate workspace, local `99cd316`)

None of them shared a working tree with the main task.

**5. Two copies, synchronised by copying.**

- **Copy-based sync.** Kimi kept a repository working copy and a "preview mirror" at `/mnt/agents/output/app`, and synchronised them by copying.
- **The 12 Dec merge found damage.** The marketing dashboard component and CSS had been **replaced instead of copied**.
- **The exports are incomplete.** According to the 12 Dec lineup, Kimi's exports have **no git history** (only each file's final version) and **drop every hidden file**: `.cursor/`, `.kimi-code/` and `.env.*.example` had to be rebuilt as "equivalent, not byte-identical".

**6. Too many destinations.**

- **Seven places held the work:**
  - `SpineInnovTech/spineworkspace-live-1`, later transferred to `Spineorg`
  - `SpineInnovTech/spineworkspace-live` (the older canonical repository)
  - `NirmalPrinceJ/spine-marketplace`
  - `NirmalPrinceJ/spineworkspace-live-1` (never compared)
  - a Bitbucket `iworg` repository (planned, never created)
  - a Replit VM
  - a Kimi Work export
- **On 13 Dec 21:27 one was named final:** `Spineorg/spineworkspace-live-1`.

---

## 3. Stage-by-stage ledger

**Verdict key**

| Verdict | Meaning |
|---|---|
| ✅ Progressive | Landed as its own commit, close to when it was built |
| 🟨 Snapshot | Landed inside a root or bulk commit; intermediate history lost |
| 🟧 Late or partial | Landed late, or only partly |
| ⛔ Not landed | Not on `main` |
| ↩ Superseded | Replaced by a later decision; correct that it is absent |

### S1 · 12 Aug · Domain topology and positioning (turns 0–9)

**What the founder set out**

- **Self-Organizing Workspace.** "A collaborative environment where humans and AI continuously structure work, context and capabilities around evolving goals."
- **Distribution.** The product ships as a plugin through a marketplace. Activation handles tenant onboarding, provisioning, deployment configuration and connector access automatically.
- **Runs inside an AI host** (ChatGPT, Claude, Perplexity) and reuses the host's connected apps.
- **Spine bridges** the connectors a host lacks, including agent-to-agent communication across environments.
- **Boundary.** The product owns the workspace execution layer, operational memory and domain UX. The platform repository owns identity, connector lifecycle, marketplace provisioning, MCP infrastructure and governance. The two sync through a versioned contract.
- **Entry and package.**
  - One Auth is the single entry; connectors are projections of the host's connections.
  - Product Package: discovery, capabilities, Spine cache, ADK, orchestrator, business context, loader, normalizer, MCP connector and tool capability.
  - "Spine is not only D1."

**What Kimi produced:** outcome-led copy for 15 domain surfaces plus common and internal subdomains, and a static `auth.html` and `index.html` subdomain system. The response was cut off, and "domain architecture misses a few" went unanswered.

**Verdict:** ↩ Superseded (see S2). Nothing was committed.

### S2 · 22 Aug · Registry correction and gap analysis (turns 10–19)

**Learning.** The 29-subdomain list from S1 was invented; 14 of its slugs did not exist in the code. When grounded in `packages/workbench-config/src/hosts.ts`, the real registry is 25 hostnames:

- 3 shared: `www` → marketing, `auth` → auth, `platform` → platform
- 18 operational hosts, all served by `apps/web`
- 4 infrastructure hosts on platform: connector, marketplace, mcp, admin

**Decision.** Platform-agnostic routing by host header, so the same build serves the 18 operational hosts with a different context.

**Named concepts:** Adaptive Workbench; agent proposal cards ("AI proposes, you dispose"); SignalStream; Memory Accumulator; MCP host adapter.

**Verdict:** ↩ Superseded by the later application topology. "Can you build clean UI?" got no output, so nothing was committed.

### S3 · 10 Dec 20:59–23:47 · Prototype → Platform → bindings → flow → three apps → full stack (turns 20–50)

**Built in order**

1. **Workspace prototype.** One permission-aware shell, 18 domains, Twin. Preview `1aa63c8667fc`.
2. **"The important thing is the Platform".** Spine Intelligence Platform as the primary product, separate from Human Workbench; 58 destinations. Preview `d4426154acd7`.
   - End-to-end journey: **Discover → Connect → Activate → Verify → Bind → Assemble context → Twin → Approve planHash → Execute → Readback → Reconcile → Audit**.
3. **Infrastructure wiring against `spine-marketplace`.** The marketplace owns discovery and distribution; One Auth and Platform own installation and execution. "Discoverable is not installable."
4. **Compile-time vs runtime bindings** for Development, Customer Zero and External.
   - Compile-time artefacts are revision-pinned discovery projections, with checksums and drift detection, and carry no grants.
   - Runtime is one shared evaluator (profile, tenant, workspace, subject, evidence, binding, approval).
   - Four-step onboarding ends in a hash-bound provisioning plan. Preview `918b1cab4e53`.
5. **Salesforce design system**, Cloud Blue `#0176D3` and navy `#032D60`, plus one CDN brand-logo resolver with a neutral fallback. Preview `31c85d0b7bde`.
6. **Flow-first reorganization.** Ribbon, previous/next, evidence rail and Module Index. **Preview loop broke here.**
7. **Journey document.** Four entry intents preserved through One Auth; onboarding Organization → Business → Connect → Activate.
8. **Role → authorized domains → existing domain views,** not a new role taxonomy.
9. **Three apps and microservices:** `apps/marketing`, `apps/platform`, `apps/workbench`, and six services. Archive `spineworkspace-live-1.tar.gz` (23:33).
10. **"Complete final repo".**
    - Runtime profiles with evidence levels 3, 4 and 5.
    - MySQL development database.
    - models.dev router and agent runtime.
    - Deployment to Docker, Cloudflare, AWS and Caddy.
    - SBOM and CI.
    - Archive `spineworkspace-live-1-final.tar.gz` (23:47).

**Claimed local commits:** `6a89bac`, `9696970` (marketplace), `6d242e2`, `0b7828d`, `ff3c1af`, `9110d52`, `513c3ef`. Every push failed with 403.

**Where it landed:** all six S3 deliverables are on `main`, all first appearing in root `9110d52`. `513c3ef` follows it.

**Verdict:** 🟨 Snapshot. The content survived, but five intermediate commits and the separate marketplace commit `9696970` are not in this repository.

### S4 · 11 Dec 00:00–05:30 · First pushes, headless thesis, MCP, living memory, governed loop (turns 51–116)

**Pushed while access worked**

| Commit | What it added |
|---|---|
| `2fe2a6c` | DigitalOcean (compute) and Composio (OAuth provider, not compute) |
| `0d5e4bd` | Infisical least-privilege resolver; reports counts only, never values |
| `f12c017` | Deployment lifecycle hooks |
| `1aa051b` | Cloud sandbox |
| `72e39a4` | Fixes from Kimi's own review: container start command, real `/health`, Droplet bootstrap, durable onboarding, dependency audit |
| `e803f91` | `PROJECT_KNOWLEDGE.md` |
| `5cf31f9` | Spine Network MCP runtime: the 29-tool public contract with parity tests against `iw-spine-network@1.1.0`; scopes `mcp.read`, `mcp.propose` and `mcp.approve`; tenant taken only from verified claims |
| `2d8890b`, `083743c` | SDK Manager, Schema Registry, Entity360 and Documentation under "Develop & Consume"; IBM Plex and OKLCH tokens; Clerk sessions |
| `d48f87d` | Living organization memory: append-only events, monotonic revisions, MySQL and PostgreSQL |
| `0833c23` | Host ingestion: host read → normalization with provenance → deduplicated Fabric append → Workbench. Twin actions: Store / Ask / Assign / Approve |
| `380e195` | The runtime resolver loads the persisted binding, its readback and the approved plan |
| `6150a88` | Governed agent skills and billing analysis |

**Discussion that set direction**

- **Evidence is the product.** "Spine is an evidence and governance fabric with three consumption surfaces. The Platform is the product; the evidence chain is the differentiator, not the Twin interface."
- **Kimi's recommendation:** stop adding modules and prove one production loop. That loop is One Auth → tenant → database → read-only provider sync → binding → Twin proposal → approval → execution → independent readback → audit receipt.
- **Founder's market insight:** customers want their existing apps integrated and meaningful KPIs, in Workbench or in their own frontends. The positioning became "**Integrate once. Compute centrally. Render anywhere.**"
- **KPI contract:** definition, source evidence, time window, scope, freshness, verification state and next action.
- **"Headless Platform".** Contracts are the product and the Console is optional.

**Not pushed in S4, after access was lost at 04:48**

- Marketplace publication lifecycle with registry readback
- 12-agent registry (no agent holds `approve_action`)
- Integration-led Services page
- Razorpay-first billing with payment gateway `:4108`

**Where it landed**

- Commits `0d5e4bd` through `380e195`: ✅ on `main`, but the Spine Network MCP runtime and SDK Manager first appear in `083743c`.
- Marketplace publication: 🟧 only through `9ecc167` "billing batch 1/12" (05:50); batches 2–12 never published.
- 12-agent registry, Services page, payment gateway and billing migrations: 🟨 first appear in root `4f07369` (11 Dec 13:06).
- Not landed:
  - ⛔ the parallel marketing task's 2027 GTM campaign ("Existing apps. Meaningful KPIs. Your surface.", Integration & KPI Assessment as a productized offer, Account Success and Technical Account Success packages). Only a mention in the work-dashboard data exists.
  - ⛔ `agent-skill-billing` (`2ef4a4f`, platform repository, never pushed).
  - ⛔ Replit VM commit `1a5c8e9`.

### S5 · 11 Dec 05:34–10:42 · Security, multimodal Fabric, Mapping Studio (turns 117–135)

**What was built**

- **Founder ruling on Fabric:** "Spine Fabric is not only SQL. It is the complete infrastructure: documents, files, images, media, JSONB and SQL."
- **Security audit:**
  - single pnpm dependency graph
  - six PostgreSQL connections that skipped certificate checks now fail closed
  - two tenant-isolation defects fixed at the service boundary
- **Fabric persistence:** scoped records, manifests, revisions and indexes, plus read-only S3 HEAD readback with workspace-prefix enforcement. Local commit `8120578`. The remote stayed partial at `83bdd71`, with 145 updates unpublished.
- **Schema Builder and KPI Mapper** (from the founder's MuleSoft brief), then the founder's correction: "map by **category**, not connector" (RAML traits and resource types). The resulting layers:

  | Layer | Contents |
  |---|---|
  | L0 | Traits and policies |
  | L1 | Category and resource contracts |
  | L2 | Provider bindings |
  | L3 | Tenant overrides |
  | L4 | KPI, goal, signal and workflow definitions |

  Scale: 18 categories, 12 canonical entities, 39 KPI templates. Screens: Metadata Discovery, Schema Builder, Relationship Builder, Auto Mapping Studio, KPI Catalog, KPI Mapper, Goal Mapper, Loop Mapper.

**Verdict:** 🟨 Snapshot. Fabric readback and Mapping Studio first appear in root `4f07369`. The security checkpoint is folded into it, with no separate commit.

### S6 · 11 Dec 13:00–18:01 · Connector discovery, tooling, first agent, Kimi Build (turns 136–160)

**Git loss.** This stage began with git loss and root `4f07369`.

**New lineage commits:**

| Commit | What it added |
|---|---|
| `ad02317` | Connector object discovery (95 canonical objects, 1,104 field IDs, 69 connector models) |
| `2f2fb36` | Atlassian and Bitbucket pipelines; Bitbucket declared authoritative at that time |
| `b7a5c60` | Cursor Cloud Agent environment |
| `b19b04c` | Kimi Code `cursor-dev` environment |
| `65b1af6`, `db829ac` | Buildx Cloud builds and pipeline |
| `0293b8d` | Docker callback allowlist |
| `dacbb54`, `5ff6ff6` | Kimi Build preparation; preview `3aea104ce821` saved, and the preview loop briefly recovered |

**Outside this repository:** the Docker MCP gateway (sign-in never completed); the first ADK agent "Engineering Delivery Copilot" (separate workspace, local `99cd316`).

**Verdict**

- The commit sequence is ✅ progressive, but on the **second history**. It joined `main` only through `c4e630d` (12 Dec).
- ADK agent: 🟧 on `main` only from `8ac2ee8` (12 Dec 18:42).

### S7 · 11 Dec 19:17–22:19 · The architecture pivot and first consolidation (turns 161–192)

This stage set the architecture that is now binding. The sequence of founder corrections:

1. **19:17 and 19:22.** Sessions were never merged, so collate them all and do not start from Fabric.
2. **19:29.** "Think the right flow first." Kimi set out three Golden Paths (connect and understand → remember and reason → propose, act, prove) and an **8-point definition of a complete module**:
   1. versioned contract
   2. authenticated service
   3. persistence and migrations
   4. real UI or API consumer
   5. isolation and failure tests
   6. SDK or MCP exposure
   7. evidence and observability
   8. documented production gate
3. **19:33 (fundamental).** **Base Spine Schema first** for the whole organization:
   - AI extracts and maps.
   - KPIs are **pulled from schema coverage**.
   - User mapping applies only to customized services.
   - Kimi recovered the earlier pipeline: sources → schema extraction → ontology → relationships → normalization → capability detection → projections.
4. **19:43.** **Host-first.** Reuse the tools already connected in Claude, ChatGPT or Kimi: "capability reuse, not credential reuse". Spine stores only references, grants and evidence, never provider tokens.
5. **19:45.** **Spine Network MCP and IW Continuity MCP federate across hosts.** Claude can use a ChatGPT-owned capability, with no credential moving between them.
6. **19:49.** **The Continuity Bridge was forgotten.**
   - It is the internal Connect & Sync runtime: "MCPs are edges; the Bridge is the flow."
   - It runs three loops: inbound understanding, outbound action and institutional memory.
7. **19:52–20:47.** **Service Management console.**
   - Inventory, topology and runners; declared is kept separate from observed.
   - Cloudflare control: 33 resource groups, four gates before any write.
   - models.dev delegation. Preview `13150c15793f`.
   - Then "make it a separate app with its own publish link", which produced the standalone app, preview `d9a544827da2`.
8. **20:57–21:00.** **Bottom-to-top build order:** contracts → identity and control plane → Service Management → memory fabric → models and agents → Agentic Home → MCP federation → Workbench → commercial and production.
9. **21:04.** The founder asked: line up every chat's merges by timestamp, then combine. Kimi recovered schema, capability, projection, continuity, Hermes, Govern, Connector, Knowledge, Loader and Pipeline packages from the older repository, and left the 29-tool contract unchanged. This produced `b320bc7` and `8b24aec`, which were **not pushed** that night.

**Where it landed**

- On the second history, merged into `main` on 12 Dec:
  - `260d9c9` Service Management, Cloudflare and models.dev
  - `7838e52` Google Cloud foundation
  - `25fc777` schema, capability and `CapabilityIntent`
  - `b320bc7` and `8b24aec` (consolidation)
- The standalone Service Management app is ↩ correctly absent. Platform became its sole owner (`afae77a`, 13 Dec).

### S8 · 12 Dec 17:20–23:40 · One app, decision register, Kimi host, merge to main (turns 193–231)

**What the founder asked for**

- **17:20 · "Every task became its own codebase".** The founder listed `app`, `spine-guide`, `first-agent`, `customer-zero-qa`, `SpineWorkspace-Live`, `spineworkspace-live-1`, `google-cloud-runtime`, `app-standalone-backup`, `websites`, the pitch decks and `spine_gtm_work`, and asked for one app.
- **18:21 · Preserve the decisions.** That produced the decision register and the Kimi host connector. Bounded host test: Kimi's GitHub → readback → Workbench `pending_governed_review`.
- **19:59 · "Absolute under"** (not a fresh request). The founder's judgement: unification was started, the health check was dropped, and control was lost.
- **20:00 · Final consolidation gate:**
  - environment and deployment bindings (headless)
  - **Customer Zero is the first tenant, not a separate app**
  - Claude's HTML analysis as the acceptance matrix
  - merge to `main`

**What Kimi produced**

- 17:20: Kimi consolidated into one canonical app and found the "substitution pattern" (originals had been replaced instead of copied).
- 18:34: PR #3 (`b69fd5a`).
- Merge `f046769`, preview `fe5a95005140`, 76 modules.
- Correctness fixes in `b980609`, preview `4162808d3398`.
- **23:04 · Framework verdict:** React 19, Vite, TypeScript, Hono, tRPC, Zod, Drizzle, MySQL/PostgreSQL. "The framework does not need replacing; activation and evidence are missing."
- **23:09 · 13-reviewer domain review:** 21 domain packages, 236 declarative views. Not production-ready; one canonical domain registry needed.
- **23:23 · Docker activation plan.**
- **23:28 · Kimi's estimate:**

  | Measure | Kimi's estimate |
  |---|---|
  | Overall | about 60% |
  | Source | about 80% |
  | Docker readiness | about 45% |
  | Production readiness | about 30% |
  | Domains live | about 15% |

- **23:30–23:40 · Porting and the Profile Toolkit.** Selective porting from `spineworkspace-live`; Profile Toolkit and Book of Records `f898420`.

**Where it landed:** ✅ progressive (`8ac2ee8`, `7cd5595`, `f898420`). The 12 Dec lineup documents themselves are ⛔ **not on `main`**; they sit on `claude/busy-turing-0o9rkv` and PR #21.

### S9 · 13 Dec 00:42–02:24 · Divergence again, startup crash, CI (turns 232–247)

- **00:42 · Founder's complaint.** "Again you diverged the code into separate directories", which explained the internal server errors.
  - Toolkit: a separate top-level module had been added; it was folded into the Fabric screen (`2c8866f`).
  - Startup crash: the production process died at module load, because onboarding and environment checks ran at import time. Fixed with lazy initialization (`bd41565`).
- **01:11 · CI failures.** Release drift, an SBOM mismatch and 13 vulnerabilities. PR #4 was merged as `b653eb6`. The workflow files were blocked (no `workflow` scope).
- **Other topics:** Docker Build Cloud's 200 minutes a month as the likely cause of builder failures; "Codex Cloud" named as the next execution environment.

**Verdict:** ✅ progressive.

### S10 · 13 Dec 09:22–15:29 · Cutover attempts, exports, PR #8 (turns 248–266)

- **The governed and Knowledge stack.** It arrived from commits authored as "Nirmal" (02:53–09:20; the Codex lane the founder assigned at 02:01) as PRs #6 and #7.
- **15:29 · "You still did not complete the full merge".** Kimi confirmed the PR #7 application layer was missing from its app, and opened **PR #8** (214 files), later merged as `96b889f`.
- **Not landed:**
  - the Bitbucket "new clean repository" (never created)
  - the Atlassian MCP connector (host storage error)
  - the Kimi Work export (a packaged plugin bundle)

**Verdict:** ✅ the knowledge runtime reached `main` from `8917162` onwards.

### S11 · 13 Dec 21:27 – 14 Dec 04:59 · Final repository, rollbacks, recovery PR #24 (turns 267–283)

- **Final repository:** `Spineorg/spineworkspace-live-1` (transferred, same history), then made **public**.
- **Rollbacks:**
  - to `fe5a95005140`: timed out twice
  - to `d9a544827da2`: Kimi swapped the **standalone Service Management** project into the preview slot (restored version `600ef152dae7`); this is the superseded design
- **02:29 · "We have not built 12 separate applications".** Recovery into the three deployables:
  - Admin surface
  - requirement register (16 founder requirements)
  - three Next.js packages found to be phantom dependencies
- **04:47 · Publishing fix.** The root `dev` script was changed to `NODE_ENV=production node dist/boot.js`.
- **04:59 · Founder's last message:** "again it's not right… when the preview is not available it means an error is in…". **Unresolved.**

**Verdict:** ⛔ PR #24 is open and not on `main`.

**PR #24 needs review before merge:**

- **Root `dev` is repointed to production.** That hides the failing workspace and turns off the Customer Zero preview by design.
- **Both registers are rewritten as one-line JSON.** Every concurrent edit then becomes a whole-file conflict.
- **Its description is inaccurate.** It adds `requirementIds` to all 20 decisions; it is not "contents unchanged".

---

## 4. Deliverable traceability

These are the first commits on `main` whose tree contains each stage deliverable, found by walking `main` in real time order.

| Stage | Deliverable | First on `main` | When (IST) | How |
|---|---|---|---|---|
| S3 | Flow-first shell (ribbon, Module Index) | `9110d52` | 10 Dec 23:47 | 🟨 root |
| S3 | Entry intents (Platform / Workspace / AI host / invitation) | `9110d52` | 10 Dec 23:47 | 🟨 root |
| S3 | Role → authorized domains | `9110d52` | 10 Dec 23:47 | 🟨 root |
| S3 | Salesforce design tokens | `9110d52` | 10 Dec 23:47 | 🟨 root |
| S3 | Compile-time vs runtime binding evaluator | `9110d52` | 10 Dec 23:47 | 🟨 root |
| S3 | Six microservices incl. MCP Pool | `9110d52` | 10 Dec 23:47 | 🟨 root |
| S4 | Infisical resolver | `0d5e4bd` | 11 Dec 00:10 | ✅ |
| S4 | Deployment hooks and rollback | `f12c017` | 11 Dec 00:21 | ✅ |
| S4 | Cloud sandbox | `1aa051b` | 11 Dec 00:27 | ✅ |
| S4 | Real health/readiness (Platform API) | `72e39a4` | 11 Dec 00:47 | ✅ |
| S4 | Project knowledge | `e803f91` | 11 Dec 01:10 | ✅ |
| S4 | 29-tool MCP runtime | `5cf31f9` / `083743c` | 11 Dec 01:42 / 02:12 | ✅ |
| S4 | SDK Manager / Schema Registry / Entity360 / Docs | `083743c` | 11 Dec 02:12 | ✅ |
| S4 | Living organization memory | `d48f87d` | 11 Dec 02:41 | ✅ |
| S4 | Host ingestion loop and Twin controls | `0833c23` | 11 Dec 03:10 | ✅ |
| S4 | Persisted binding → dispatch eligibility | `380e195` (contract state already in `9110d52`) | 11 Dec 03:23 | ✅ |
| S4 | Marketplace publication with registry readback | `9ecc167` "batch 1/12" | 11 Dec 05:50 | 🟧 partial |
| S4 | 12-agent registry (Marketplace Onboarding Agent) | `4f07369` | 11 Dec 13:06 | 🟨 root |
| S4 | Razorpay billing, payment gateway `:4108`, migrations | `4f07369` | 11 Dec 13:06 | 🟨 root |
| S4 | Integration-led Services page | `4f07369` | 11 Dec 13:06 | 🟨 root |
| S4 | 2027 GTM campaign (parallel task) | — | — | ⛔ |
| S5 | Fabric `fabric.read` and S3 readback | `4f07369` | 11 Dec 13:06 | 🟨 root |
| S5 | Mapping Studio (8 screens, L0–L4) | `4f07369` | 11 Dec 13:06 | 🟨 root |
| S6 | Connector object discovery | `ad02317` | 11 Dec 13:16 | ✅ (2nd history) |
| S6 | Kimi Code `cursor-dev` | `b19b04c` | 11 Dec 14:18 | ✅ (2nd history) |
| S6 | Docker callback allowlist | `0293b8d` | 11 Dec 15:32 | ✅ (2nd history) |
| S6 | First ADK agent (`spine-guide`) | `8ac2ee8` | 12 Dec 18:42 | 🟧 late |
| S7 | Service Management console | `260d9c9` | 11 Dec 20:47 | ✅ (2nd history) |
| S7 | Cloudflare resource catalog | `260d9c9` | 11 Dec 20:47 | ✅ (2nd history) |
| S7 | models.dev delegation | `260d9c9` | 11 Dec 20:47 | ✅ (2nd history) |
| S7 | `CapabilityIntent` / Base Spine Schema packages | `25fc777` | 11 Dec 21:38 | ✅ (2nd history) |
| S7 | Continuity Bridge | Concept in docs since `9110d52`; runtime ADR `c8154e8` (13 Dec 20:01) | — | Declared, not implemented (register: `in_progress`) |
| S7 | Standalone Service Management app | — | — | ↩ superseded |
| S8 | Architecture decision register | `8ac2ee8` | 12 Dec 18:42 | ✅ |
| S8 | Kimi host connector | `8ac2ee8` | 12 Dec 18:42 | ✅ |
| S8 | Environment & deployment bindings | `7cd5595` | 12 Dec 20:40 | ✅ |
| S8 | Implementation acceptance matrix | `7cd5595` | 12 Dec 20:40 | ✅ |
| S8 | Profile Toolkit / Book of Records | `f898420` | 13 Dec 00:23 | ✅ |
| S9 | Docker CI smoke harness | `d9805e0` | 13 Dec 01:32 | ✅ |
| S10 | Governed Knowledge runtime | `8917162` | 13 Dec 08:21 | ✅ |
| S11 | Admin surface and requirement register | — | — | ⛔ PR #24 open |

**Work that exists only off `main`**

| Item | Where it is |
|---|---|
| 12 Dec "Session 1–12" reconstruction and its lineup documents | `claude/busy-turing-0o9rkv`, `claude/keen-dirac-amyutk` (PR #21) |
| Platform auth runtime | `codex/platform-auth-runtime-1212` (48 commits) |
| Source recovery | `feat/source-recovery-20261213` (11 commits, PR #20) |
| Kimi recovery | `recovery/complete-spine-20261214` (6 commits, PR #24) |
| Seven CI commits from 13 Dec: Bitbucket mirroring, Cloudflare-dev deploys, Netlify configs, binding Infisical secrets into the pipeline, and the Radix clean-install fix | `release/github-final` (several are superseded by `github-release-authority`) |
| Six open PRs (#19–#24) and PR #11, which would auto-approve and merge pull requests once checks pass | — |

---

## 5. Decisions: what was decided, how it evolved, and what is not yet recorded

### Decisions from the conversation that are in the binding register

| Conversation decision (stage) | Register entry |
|---|---|
| One operations application; Customer Zero is the first tenant (S8) | `unified-operations-app` |
| Base Spine Schema first for the organization (S7 19:33) | `base-spine-schema-first` |
| AI extraction and mapping; KPIs from coverage (S7) | `ai-extraction-and-mapping` |
| Host-first capability reuse (S7 19:43) | `host-first-capability-reuse` |
| Cross-host federation through the two MCP planes (S7 19:45) | `cross-host-capability-federation` |
| Plan → approval → readback → reconcile (S3, S4) | `governed-execution-chain` |
| Multimodal Fabric (S5 06:05) | `multimodal-spine-fabric` |
| Personal / Work / Organization memory separation (S7, S8) | `memory-layer-separation` |
| Service Management is declared vs observed (S7) | `service-management-control-plane` |
| models.dev delegation (S7) | `model-delegation-and-agent-runtime` |
| Kimi as host connector (S8) | `kimi-host-connector` |
| Product vs platform boundary (S1) | `product-and-platform-repository-boundary` |
| No production claims from fixtures or previews (throughout) | `evidence-before-production-claims` |
| Continuity Bridge as the runtime (S7 19:49) | `continuity-bridge-runtime` (`in_progress`, 5 pending evidence items) |

### How the decisions evolved, newest first

| Concept | Status | History |
|---|---|---|
| Runtime | **Evolved** | Docker / DigitalOcean / AWS (S3–S4) → Google Cloud for execution with Cloudflare at the edge (S7) → `cloudflare-first-runtime` (13 Dec). `hybrid-runtime-allocation` is superseded. |
| Release authority | **Evolved** | GitHub (S4) → Bitbucket authoritative (S6, 11 Dec) → Bitbucket cutover (S10) → `github-release-authority` (13 Dec). Bitbucket is retired. |
| Applications | **Evolved** | 25 hosts on `apps/web` (S2) → Platform + Workbench (S3) → Marketing + Platform + Workbench (S3) → standalone Service Management (S7) → **Marketing, Platform, Docs; Workbench portable** (`three-application-topology`, 13 Dec). |
| Data plane | **Evolved** | MySQL development database (S3) → MySQL + PostgreSQL (S4–S5) → Neon PostgreSQL as the "fortress" with Cloudflare owning operational state (`data-plane-split`, declared). |
| Mapping | **Evolved** | Per-connector mapping (S5 10:24) → category contracts L0–L4 (S5 10:42) → **AI-first, Mapping Studio only for customized services** (S7 19:33). |
| Billing | **Evolved** | Stripe-first → **Razorpay-first, provider-neutral**; pricing (D-07) still open. |
| Subdomain landing system | **Superseded** | The S1 static HTML for 29 subdomains was invented, then corrected in S2 against `hosts.ts`. |
| "12 separate apps" in Kimi's output folders | **Superseded** | Not a design; a side effect of separate task workspaces (S8, S11). |

### Decisions made in the conversation that the register did not record

These are now recorded in [ADR-2026-12-14-01](../../canonical/adr/ADR-2026-12-14-01-decisions-recovered-from-kimi-conversation.md). Founder-directed decisions are `accepted`; the two agent recommendations are `proposed` until the founder accepts them. "One live loop first" was not added, because `docs/planning/BUILD_SEQUENCE.md` already makes it binding.

- **Headless-first.** "Integrate once. Compute centrally. Render anywhere"; contracts are the product (S4).
- **Category contracts.** The L0–L4 model: traits, category and resource contracts, provider bindings, tenant overrides, KPI and goal definitions (S5).
- **Bindings per runtime profile.** Compile-time vs runtime bindings, with evidence levels 3, 4 and 5 for Development, Customer Zero and External (S3).
- **Definition of done.** The 8-point definition of a complete module, and "a generic module page is not an implementation" (S7).
- **One live loop first.** Prove one real governed vertical slice before expanding (S4 and S7, repeated in S8).
- **Agents never approve.** Agents never hold approval authority (`approve_action`), and autonomy escalation is refused (S4).
- **Razorpay-first billing** behind a provider-neutral boundary (S4).
- **Design system.** Salesforce Cloud Blue and navy semantic tokens, IBM Plex, OKLCH, one CDN logo resolver with a neutral fallback (S3–S4).
- **Docker sandboxing.** A shared Docker service runtime is not a shared agent sandbox: no Docker socket and no credentials for agents (S8).

---

## 6. The agreed end-to-end flow, as it stands

**The doctrine (S7):** Base Spine Schema first; host capabilities second; AI understanding third; native integrations only where no capability exists.

**Layers, bottom to top** (S7 21:00, now `BUILD_SEQUENCE.md`):

1. Contracts and kernel: schema, record envelope, evidence states, registries, One Auth scope, `CapabilityIntent`
2. Identity and control plane
3. Service Management (Platform surface)
4. Connectivity and memory fabric (Continuity Bridge, Fabric)
5. Model and agent runtime (models.dev, agents, skills)
6. Agentic Home (Platform surface)
7. MCP federation: Spine Network MCP and IW Continuity MCP
8. Workbench and solutions (portable Workbench)
9. Commercial and production readiness

**Three loops run through the Continuity Bridge:**

| Loop | Path |
|---|---|
| Inbound understanding | Host or provider capability → extraction → normalization with provenance → additive schema growth → Fabric → KPI coverage → projections |
| Outbound action | Intent → resolver → frozen plan → human approval → execution through the owning host → independent readback → reconciliation |
| Institutional memory | Evidence → classification → promotion → Organization, Work and Personal memory → context assembly |

**Acceptance path to prove first:** Customer Zero only, which means:

1. One tenant, with One Auth.
2. One host-owned connector, reading and doing one approved write with independent readback.
3. One real Fabric artifact.
4. One live model run and authenticated MCP.
5. Operational acceptance.
6. Only then external tenants and paid billing.

---

## 7. UI design record

- **Shells.** One permission-aware Platform shell with flow groups:
  - Start, Connect, Context, Govern, Operate, Develop & Consume
  - a workflow ribbon with previous/next, an evidence rail, and a Module Index of all modules
  - a separate onboarding route
  - four entry intents preserved through One Auth
- **Design system.**
  1. Nexify dark theme (Aug)
  2. light control plane (10 Dec)
  3. **Salesforce Cloud Blue `#0176D3` and navy `#032D60`**, semantic status colours
  4. IBM Plex fonts, OKLCH tokens, larger controls, keyboard-operable tables and tabs, consistent focus rings (11 Dec)
- **Brand logos** come from one CDN resolver, with a neutral fallback and the OpenAI mark in white on navy.
- **Screens introduced**, in order:
  - Platform journey screens (Connectors, Integration Manager, Activation, Bindings, Memory, Context Bundle, Twin, Approvals, Execution, Audit, Observability, Access, Applications, Usage)
  - SDK Manager, Schema Registry, Entity360 (dockable evidence inspector), Documentation
  - Mapping Studio (8 screens)
  - Billing console
  - Service Management (inventory, topology, runners, Cloudflare, model delegation)
  - Environment & Deployment
  - Architecture Decisions
  - Profile Toolkit (as a Fabric tab)
  - Admin (PR #24, not merged)
- **Workbench.** Role → authorized domains → existing domain views. Customer Success, for example, shows Account 360, Renewal Risk, Onboarding and Executive Briefing. Application and Canvas modes show the same records; Canvas notes are local and never canonical.
- **UX rules held throughout:**
  - Declared, observed, executed, read back and reconciled are always shown separately.
  - "Reachable" never shows as "Healthy".
  - Missing evidence shows as partial, stale, restricted, conflicting or cannot-assess, never as a fabricated zero.
  - Sample data is labelled.
  - Preview is never production.
  - Checks ran at 375, 768, 1024 and 1440 px with zero console errors.
- **Previews, as a record of review:**
  - `1aa63c8667fc` → `d4426154acd7` → `918b1cab4e53` → `31c85d0b7bde` (10 Dec)
  - *loop broken*
  - `3aea104ce821` (11 Dec 18:01) → `13150c15793f` (20:34) → `d9a544827da2` (standalone Service Management, 22:19)
  - `74cc236f934a`, `fe5a95005140`, `4162808d3398`, `cbc83dbc455c` (12 Dec)
  - `600ef152dae7`, `4504304b9977`, `877c9d9a7b5a` (14 Dec)

---

## 8. Learnings

1. **A visible preview after each step was the real quality gate.** When it stopped, work continued unreviewed for days. Any future agent lane should make the preview (or CI) the step that cannot be skipped.
2. **A chat sandbox is not a repository.** Git can disappear between turns, exports drop history and hidden files, and "local commit" means nothing until it is pushed and read back.
3. **One task, one working tree, one branch, one PR.** Parallel tasks in separate workspaces, joined by pasting output between chats, produced snapshots, lost originals (the substitution pattern) and three roots.
4. **Grant the access the work needs before it starts.** Contents write and Workflow scopes were missing at the moments that mattered, which turned commits into snapshots and batches 2–12 into nothing.
5. **The founder's corrections were the architecture.** Every load-bearing decision was a founder correction, and each came after the agent had drifted toward building more modules:
   - Platform is primary
   - schema first
   - AI maps
   - host-first
   - federation
   - Continuity Bridge
   - Customer Zero as a tenant
   - one app
6. **Credentials never belong in a conversation.** Several credentials were exposed in the Kimi conversation and must be rotated. The specific list is kept outside this public repository.

---

## 9. Archive verification, and what is still unconfirmed

### 9.1 Local tar submissions: verified (14 Dec)

**What was checked.**

- 15 files were uploaded. By SHA-256 they are 5 distinct archives; the other 10 are byte-identical duplicates.
- Every archive was checked for unsafe members (none), unpacked into its own empty folder, and its file tree rebuilt in a separate git index.
- The tree hash was compared with the commit that the archive's own `git archive` header names.

**Results**

| Archive (Kimi download) | Transcript turn | Kimi file ID = SHA-256 | Source commit | Tree vs commit |
|---|---|---|---|---|
| `spineworkspace-live-1.tar(.gz)` | 10 Dec 23:33 | `a69cd77d…` | `9110d52` | **Identical** (200 files) |
| `spineworkspace-live-1-final-2.tar` | 10 Dec 23:47 | — (.tar copy) | `513c3ef` | **Identical** (260 files) |
| `spineworkspace-live-1-final_3.tar` | 11 Dec 00:00 | — (.tar copy) | `2fe2a6c` | **Identical** (267 files) |
| `spineworkspace-live-1-final_2.tar(.gz)` | 11 Dec 00:34 | `fd226714…` | `72e39a4` | **Identical** (310 files) |
| `spine-website.tar.gz` | none (dated 3 Dec) | — | none | **Not in repository history** |

**What this settles**

- **No loss in these four.** All four Kimi "download the complete repository" archives are exact exports of commits already on `main`.
- **No lost work hides in them.** They contain no `.git` and nothing beyond those commits. They cannot recover:
  - the five pre-`9110d52` sandbox commits
  - the marketplace commit `9696970`
  - the work committed only locally after 04:48 on 11 Dec (`8120578`, `1f37455`, Mapping Studio `481b2ab`)
- **That local work's content did reach `main`,** inside the `4f07369` snapshot. Only its separate commits and history are missing.
- **`spine-website` is new.** It is a static marketing-site prototype from 3 Dec, earlier than every session in this transcript, so it came from some other tool or session.
  - Title: "Spine Intelligence Platform: Stop rebuilding context. Start moving work forward."
  - Design: Instrument Serif/Sans, deep navy with a cyan accent.
  - Real copy on 5 pages; 14 placeholder pages; the pricing page names plans but shows no prices.
  - **None of its files, copy or design exists on any branch.** If its positioning matters, carry it into `apps/marketing` deliberately; it never landed.

### 9.2 Still unconfirmed: the three local Kimi folders

The three local folders under `KIMI 1.0` are the only possible remaining copies of:

- the 10 Dec intermediate commits (`6a89bac` … `ff3c1af`, `9696970`)
- the 11 Dec local work before the git loss (`8120578`, `1f37455`)
- the parallel marketing task's site
- `agent-skill-billing`
- the ADK agent's original workspace

That is if they survived at all. The archives in 9.1 do not hold any of it.

**To compare them:** a read-only manifest of the folders (supplied during the reconciliation session as `kimi-manifest.sh`) records each file's size, time and git blob hash, plus any local git logs, without copying contents. Matching it against this repository marks every file as one of:

- identical to `main`
- identical only to a branch
- older than `main`
- newer than `main`
- never committed

That settles the question file by file. Any local git histories found will show whether the lost commits still exist.

---

## 10. Follow-ups (owner: founder)

1. **Rotate every credential exposed in the Kimi conversation.** The list is kept outside this public repository. Never commit the Kimi export, or anything copied from it, to this repository.
2. **Choose one integration path** for the open recovery PRs (#20, #21, #24) and pause the others. Do not merge #11 (auto-approve and merge) while several agents are pushing.
3. **Fix the preview at its root cause:** find the workspace whose `dev` fails. Don't repoint `dev` to production as PR #24 does.
4. **Accept or reject the two proposed decisions** (`module-definition-of-done`, `docker-runtime-not-agent-sandbox`). The other six from section 5 are recorded as accepted in ADR-2026-12-14-01.
