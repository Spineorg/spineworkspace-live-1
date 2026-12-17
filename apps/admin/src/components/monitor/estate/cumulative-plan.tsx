"use client";

import Link from "next/link";
import { Button } from "@spineworkspace/design-system/primitives";

import { recordTitleClass } from "@/lib/typography";
import { EstateNoteHeader } from "./estate-note-header";
import { platformHref } from "@/lib/app-origins";

const MONTHS = [
  { m: "Dec", c: 63 }, { m: "Jan", c: 8 }, { m: "Feb", c: 45 }, { m: "Mar", c: 313 },
  { m: "Apr", c: 637 }, { m: "May", c: 124 }, { m: "Jun", c: 588 }, { m: "Jul", c: 526 },
  { m: "Aug", c: 416 }, { m: "Sep", c: 755 }, { m: "Oct", c: 1786 }, { m: "Nov", c: 200 },
];

// ── All 59 GitHub repos, categorized ──
const GITHUB_ESTATE = [
  {
    cat: "The monorepo — where we build now (FOCUS HERE)",
    color: "bg-foreground text-background",
    repos: [
      { name: "spineworkspace-live", size: "355 MB", lang: "TypeScript", note: "The product. 13 apps, 50+ packages, 9 planes. 5,390 commits. This is where every new workbench ships. Everything else is archive.", action: "BUILD HERE" },
    ],
  },
  {
    cat: "Published design system — use it, don't rebuild it",
    color: "bg-success-muted text-success-muted-foreground",
    repos: [
      { name: "design-system", size: "136 KB", lang: "TypeScript", note: "Public. @spineworkspace/design-system v1.0.0 — --iw-* tokens, 47 primitives, Twin grammar. Import it, don't copy it.", action: "PUBLISHED" },
    ],
  },
  {
    cat: "Large repos — archive, don't harvest (delays main product)",
    color: "bg-muted-foreground text-background",
    repos: [
      { name: "org-mem.bookofprojects-integratewise", size: "314 MB", lang: "—", note: "Org memory corpus — 00-09 continuity. Already in docs/canon. Archive with README redirect.", action: "ARCHIVE" },
      { name: "packs-sdk", size: "267 MB", lang: "TypeScript", note: "Packs SDK — predecessor to packages/capability. Only check if a pack blocks workbench. Otherwise archive.", action: "ARCHIVE" },
      { name: "spinemarketing", size: "189 MB", lang: "TypeScript", note: "Marketing site. Only compare if apps/marketing is blocked. Otherwise archive.", action: "ARCHIVE" },
      { name: "v0-integratewise-core-engine", size: "151 MB", lang: "TypeScript", note: "Early v0 experiments. Archive. Only revisit if projection is blocked.", action: "ARCHIVE" },
      { name: "integratewise-march", size: "88 MB", lang: "TypeScript", note: "First monorepo attempt. Direct ancestor. Archive.", action: "ARCHIVE" },
      { name: "integratewise-ai-workspace", size: "82 MB", lang: "TypeScript", note: "AI Workspace — Twin Chat origins. Already in monorepo. Archive.", action: "ARCHIVE" },
    ],
  },
  {
    cat: "Workbench & product surfaces — archive (UX already in monorepo)",
    color: "bg-muted-foreground text-background",
    repos: [
      { name: "Workspacelive", size: "36 MB", lang: "TypeScript", note: "Workspace Live — early workbench shell. Already in packages/workbenches. Archive.", action: "ARCHIVE" },
      { name: "Integratewise-docs-wiki", size: "26 MB", lang: "—", note: "Docs wiki — pre-canon. Already in docs/canon. Archive.", action: "ARCHIVE" },
      { name: "iw-one-auth-ecosystem", size: "21 MB", lang: "TypeScript", note: "One Auth ecosystem — now apps/one-access. Archive.", action: "ARCHIVE" },
      { name: "Integratewisebusinessoperationsdesign", size: "12 MB", lang: "—", note: "Business operations design — now spine-schema. Archive.", action: "ARCHIVE" },
      { name: "customer-zero", size: "7.8 MB", lang: "TypeScript", note: "Customer Zero — controlled beta tenant. Keep as reference tenant.", action: "KEEP" },
      { name: "integratewise-loveable-marketing", size: "8.9 MB", lang: "—", note: "Lovable marketing — Lovable surfaces. Only harvest if workbench is blocked. Otherwise archive.", action: "ARCHIVE" },
      { name: "integratewise-views", size: "—", lang: "TypeScript", note: "Views — now packages/workbenches. Archive.", action: "ARCHIVE" },
      { name: "integratewise-insights", size: "717 KB", lang: "—", note: "Insights — now workbench KPIs. Archive.", action: "ARCHIVE" },
    ],
  },
  {
    cat: "Auth, MCP & platform primitives",
    color: "bg-primary text-primary-foreground",
    repos: [
      { name: "iw-spine-network-mcp", size: "3.5 MB", lang: "TypeScript", note: "Spine Network MCP — MCP server for spine. Now packages/spine-network.", action: "MIGRATED" },
      { name: "iw-mcppool-mcp-server", size: "—", lang: "TypeScript", note: "MCP Pool server — now services/mcp-pool. Check for pool logic not yet migrated.", action: "COMPARE" },
      { name: "hub-controller", size: "—", lang: "TypeScript", note: "Hub controller — original hub. Now apps/web + gateway. Historical.", action: "ARCHIVE" },
      { name: "hub-platform", size: "—", lang: "TypeScript", note: "Hub platform — platform layer. Now services/platform.", action: "ARCHIVE" },
      { name: "integratewise-webhooks", size: "—", lang: "TypeScript", note: "Webhooks — early webhook handling. Now services/gateway.", action: "ARCHIVE" },
      { name: "integratewise-digmemory", size: "1.3 MB", lang: "TypeScript", note: "Digmemory — early memory layer. Now packages/memory + hermes-spine-memory.", action: "ARCHIVE" },
    ],
  },
  {
    cat: "Marketing & brand",
    color: "bg-foreground/75 text-background",
    repos: [
      { name: "IntegrateWise-marketing-site", size: "4.8 MB", lang: "TypeScript", note: "Marketing site — another marketing iteration. Consolidate into apps/marketing.", action: "CONSOLIDATE" },
      { name: "Integratewisestorymarketing", size: "3.8 MB", lang: "—", note: "Story marketing — narrative marketing. Check for brand voice.", action: "REVIEW" },
      { name: "Website / Website_new", size: "—", lang: "TypeScript", note: "Website iterations — early marketing sites. Historical.", action: "ARCHIVE" },
      { name: "product-marketing", size: "—", lang: "—", note: "Product marketing — product positioning. Check for pricing/packaging.", action: "REVIEW" },
      { name: "org-memory", size: "—", lang: "—", note: "Org memory (private) — 00-09 corpus mirror. Keep as backup.", action: "KEEP" },
    ],
  },
  {
    cat: "Experiments, forks & archive",
    color: "bg-muted-foreground text-background",
    repos: [
      { name: "integratewise-os", size: "1.4 MB", lang: "TypeScript", note: "Pre-rebrand OS concept — 4 Hats Architecture. Historical.", action: "ARCHIVE" },
      { name: "Ainativeintegration", size: "1.1 MB", lang: "TypeScript", note: "AI Native Integration — AI integration experiments.", action: "ARCHIVE" },
      { name: "AccountSuccess / account-success", size: "—", lang: "TypeScript", note: "Account Success — CS domain. Now packages/workbenches (CS workbench).", action: "MIGRATED" },
      { name: "Explore-Wise", size: "—", lang: "—", note: "Explore Wise — discovery experiments. Predecessor to activation.", action: "ARCHIVE" },
      { name: "chat", size: "1.8 MB", lang: "TypeScript", note: "Chat — early Twin Chat. Now apps/web Twin Chat.", action: "ARCHIVE" },
      { name: "docs / documentations", size: "3.2 MB", lang: "—", note: "Docs — early docs. Now docs/canon.", action: "ARCHIVE" },
      { name: "packs-examples", size: "1 KB", lang: "—", note: "Packs examples — example packs. Check for examples not in capability.", action: "REVIEW" },
      { name: "pixel-perfect-clone-71863 / pixel-perfect-ui", size: "—", lang: "—", note: "Pixel perfect ��� UI experiments. Harvest any unique components.", action: "REVIEW" },
      { name: "kindred-connection (+ fork)", size: "—", lang: "—", note: "Kindred — unrelated experiment. Archive.", action: "ARCHIVE" },
      { name: "agents-starter-archive", size: "—", lang: "—", note: "Agents starter — early agent experiments. Now agent-registry.", action: "ARCHIVE" },
      { name: "workflows-starter-template", size: "503 KB", lang: "—", note: "Workflows starter — workflow experiments. Now services/pipeline.", action: "ARCHIVE" },
      { name: ".github", size: "—", lang: "—", note: "Org .github — org-level GitHub config. Keep.", action: "KEEP" },
    ],
  },
];

const VERCEL_PROJECTS = [
  { name: "spineworkspace-live", url: "https://dev.spineworkspace.com", status: "PRIMARY", note: "The monorepo — where we build. All new workbenches ship here." },
  { name: "project-memory-summary", url: "https://org-memory.spineworkspace.com", status: "RECORDED", note: "Org memory — 00-09 corpus. Keep as reference." },
  { name: "integratewise-ai-workspace", url: "https://ai-workspace.spineworkspace.com", status: "RECORDED", note: "AI Workspace — Twin Chat origins. Harvest UX." },
  { name: "integratewise-live-desktop", url: "https://platform.integratewise.ai", status: "RECORDED", note: "Desktop — platform.integratewise.ai. Check vs apps/desktop." },
  { name: "integratewise-web / integratewise-platform", url: "https://app.iw-torso.ai / https://platform.iw-torso.ai", status: "RECORDED", note: "Torso — legacy platform. Route via Estate Hub, don't rebuild." },
  { name: "integratewise-one-access", url: "https://auth.iw-torso.ai", status: "RECORDED", note: "One Access — auth.iw-torso.ai. Now apps/one-access. Migrate." },
  { name: "twinchat", url: "https://twinchat-ten.vercel.app", status: "RECORDED", note: "TwinChat — standalone Twin. Now in apps/web. Archive after harvest." },
  { name: "integratewise-os", url: "https://integratewise-os-alpha.vercel.app", status: "RECORDED", note: "Pre-rebrand OS alpha. Historical." },
  { name: "customer-zero", url: "https://zerocustomer.vercel.app", status: "RECORDED", note: "Customer Zero — beta tenant. Keep as reference." },
  { name: "integratewise-march", url: "https://integratewise-march-spineinnovtech-4270.vercel.app", status: "RECORDED", note: "March — first monorepo. Historical." },
  { name: "integratewise-spine", url: "https://integratewise-spine.vercel.app", status: "RECORDED", note: "Spine — spine experiments. Now packages/spine-schema." },
  { name: "business-intelligence", url: "https://business-intelligence-spineinnovtech-4270.vercel.app", status: "RECORDED", note: "BI — business intelligence views. Harvest KPIs." },
  { name: "accountsuccess", url: "https://accountsuccess.vercel.app", status: "RECORDED", note: "Account Success — CS views. Harvest into CS workbench." },
  { name: "spinemarketing", url: "https://spinemarketing-omega.vercel.app", status: "RECORDED", note: "Spine marketing — marketing site. Consolidate into apps/marketing." },
  { name: "marketing-website", url: "—", status: "NO URL", note: "Marketing website — no deployment. Check if needed." },
  { name: "+ 56 more Vercel projects", url: "—", status: "MIXED", note: "Consolidated, deprecated, and experiment projects. Most are DEPLOYMENT_NOT_FOUND or consolidated. See full list in Estate Hub." },
];

const PHASES = [
  { name: "Groundwork", when: "Dec 25–Jan 26", note: "Hub controller, webhooks, first marketing surface.", commits: 71 },
  { name: "Unified shell", when: "Feb 26", note: "150+ roles, 50+ industries → one shell. “Role determines view.”", commits: 45 },
  { name: "Signal & governance", when: "Mar 26", note: "Canonical ID extraction, KT Note data-flow, Flows A/B/C.", commits: 313 },
  { name: "Connectors & Twin Chat", when: "Apr 26", note: "11 connector gaps closed. Twin Chat entity-scoped.", commits: 637 },
  { name: "Memory & resilience", when: "May 26", note: "Memory layer, gateway resilience, “ZERO PYTHON”.", commits: 124 },
  { name: "Constitution frozen", when: "Jun 26", note: "Platform Constitution v1.0, Three Pillars, 4 tags in 6 days.", commits: 588 },
  { name: "Spine Network", when: "Jul 26", note: "spine-mcp → spine-network, 64-row connector catalog.", commits: 526 },
  { name: "Rebrand", when: "Aug 26", note: "IntegrateWise → SpineWorkspace. Business-context-first.", commits: 416 },
  { name: "Canon freeze", when: "Sep 26", note: "Identity, first-release vertical, fabric state model frozen.", commits: 755 },
  { name: "Go-live gate", when: "Oct 26", note: "Heaviest month ×2.4. Release engineering replaces feature work.", commits: 1786 },
  { name: "Onboarding & workbench", when: "Nov 26", note: "Registry-backed host picker, single auth, workbench language.", commits: 200 },
];

const GAPS = [
  { id: "G-02", title: "Personal Contextual Spine does not exist", status: "open", sev: "CRITICAL", note: "Zero code matches. First-class personal plane missing." },
  { id: "G-05", title: "Spine Agents not first-class", status: "open", sev: "HIGH", note: "agent-registry is one file. No per-agent identity/authority/memory." },
  { id: "G-07", title: "Activation Bridge / Discovery Engine unfindable", status: "open", sev: "HIGH", note: "PR #778 adds workspace_activations. Still no canonical mapping." },
  { id: "G-10", title: "AI continuity has no persistent home", status: "open", sev: "HIGH", note: "hermes-spine-memory has zero consumers. Twin memory is in-memory Map." },
  { id: "G-14", title: "Secret rotation & history purge", status: "open", sev: "HIGH", note: "DESCOPE_HOST_KEY_* need re-mint with host_adapter claim." },
  { id: "G-28", title: "Three identity providers in Gateway", status: "open", sev: "HIGH", note: "Clerk + Descope + Neon principal paths. Needs single-auth decision." },
  { id: "G-25", title: "Goals-based operating profiles", status: "open", sev: "—", note: "Schema + routes landed. Live-proven AS/TAS + second-tenant denial pending." },
  { id: "G-24", title: "Relational store portability", status: "partly", sev: "—", note: "RelationalStoreAdapter + parity tests. Needs non-Neon live proof." },
  { id: "G-23", title: "Contributor entry-point surface", status: "open", sev: "—", note: "Phase 1 done. Phases 2–5 open: metrics, facades, blast-radius proof." },
  { id: "G-29", title: "Host estate self-reporting", status: "open", sev: "MEDIUM", note: "Hosts must self-report via re-minted DESCOPE_HOST_KEY_*." },
  { id: "G-27", title: "Dead unit-test step in CI", status: "open", sev: "MEDIUM", note: "Hard gates pass, but one job runs no tests." },
  { id: "G-08", title: "No single canonical doc root", status: "partly", sev: "MEDIUM", note: "Canon + gap register disciplined. Docs still sprawl (20+ top-level folders)." },
];

const CUMULATIVE_PLAN = [
  {
    lane: "A — Close the workbench loop (DO THIS FIRST)",
    why: "The Human Workbench exists as code (packages/workbenches, 18 domains) but is not the default product surface. The AI Workbench has no persistent continuity. Without closing the loop, the canon invariant is prose, not product. This is the main product — everything else waits.",
    steps: [
      { what: "Make dev.spineworkspace.com the workbench", owner: "apps/web + gateway", doneWhen: "Authenticated principal → tenant → workspace → projection �� workbench. No fixture fallback.", gap: "G-07, G-22" },
      { what: "Wire AI continuity to a real store", owner: "hermes-spine-memory + continuity", doneWhen: "Twin writes land in ai:{agentId} namespace, survive restart, never auto-promote to org.", gap: "G-10" },
      { what: "Personal Contextual Spine — thin slice", owner: "spine + projection-engine", doneWhen: "One personal plane (e.g. personal notes) with privacy boundary + governed promotion.", gap: "G-02" },
      { what: "Spine Agents — one governed agent", owner: "agent-registry + govern + hermes", doneWhen: "One agent with identity, authority record, memory namespace, capability grant, shared Work state.", gap: "G-05" },
    ],
  },
  {
    lane: "B — Make the estate one product (PARALLEL, NOT BLOCKING)",
    why: "71 Vercel projects, 30+ Cloudflare Workers. Customers see fragments. But don't migrate them — route them. Estate Hub is the front door. Zero migration, zero delay to main product.",
    steps: [
      { what: "Estate Hub as the front door", owner: "apps/admin/src/app/(console)/monitor/estate", doneWhen: "Every surface listed with recorded hosting and source. The list does not measure health or visitors. Users discover workbenches here, then deep-link out.", gap: "—" },
      { what: "Single auth across the estate", owner: "one-access + gateway", doneWhen: "One principal, one session, every surface. Clerk/Descope/Neon → one. Gateway strips caller identity.", gap: "G-28" },
      { what: "Host estate self-reporting", owner: "mcp-pool + gateway", doneWhen: "Every host reports discovered sources via re-minted DESCOPE_HOST_KEY_* with host_adapter claim.", gap: "G-29, G-14" },
      { what: "Lovable UX — only if workbench is blocked", owner: "packages/workbenches", doneWhen: "Only harvest Lovable views if a workbench is blocked. Otherwise, build new with --iw-* tokens. Don't delay main product for UX polish.", gap: "—" },
    ],
  },
  {
    lane: "C — Prove it’s real (GATES, NOT DOCS)",
    why: "The through-line of 10 months: the project mistakes describing the system for building it. Jun/Aug (most docs) have fewest commits; Sep/Oct (most commits) have least new doctrine. Healthiest stretch is Sep–Oct where verify gates forced docs and code to agree. Keep gates green, not docs long.",
    steps: [
      { what: "Keep the three verify gates green", owner: "CI + gateway + spine", doneWhen: "verify:gateway-bindings, verify:spine-schema, verify:intelligence-govern pass on every PR.", gap: "G-13 → G-27" },
      { what: "Goals-based operating profiles — live-proven", owner: "spine + pipeline + web", doneWhen: "OrganizationOperatingProfile → Goal → MetricSourceBinding → MetricObservation → GoalEvaluation → AS/TAS block. Second-tenant denial receipt.", gap: "G-25" },
      { what: "Relational store portability — live proof", owner: "adapters + spine", doneWhen: "Same canonical read over Neon HTTP and pg wire. One non-Neon Postgres host in CI.", gap: "G-24" },
      { what: "Contributor entry points — measure, don’t just document", owner: "docs/canon + CI", doneWhen: "check:developer-entry-points-alignment + deep-import analysis. Facades only where evidence shows repeated traversal.", gap: "G-23" },
    ],
  },
];

function StatusDot({ status }: { status: string }) {
  const map: Record<string, string> = {
    closed: "bg-success-muted-foreground", verified: "bg-success-muted-foreground",
    open: "bg-warning-muted-foreground", partly: "bg-primary", superseded: "bg-muted-foreground",
    live: "bg-success-muted-foreground", build: "bg-muted-foreground",
  };
  return <span className={`inline-block h-2 w-2 rounded-full ${map[status] || "bg-border"}`} />;
}

function SevBadge({ sev }: { sev: string }) {
  if (sev === "—") return <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">—</span>;
  const c = sev === "CRITICAL" ? "bg-[var(--danger-muted)] text-[var(--danger-muted-foreground)] ring-danger/40" : sev === "HIGH" ? "bg-[var(--warning-muted)] text-[var(--warning-muted-foreground)] ring-warning/40" : "bg-muted text-muted-foreground ring-border";
  return <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold tracking-wide ring-1 ${c}`}>{sev}</span>;
}

function ActionBadge({ action }: { action: string }) {
  const map: Record<string, string> = {
    "BUILD HERE": "bg-foreground text-background",
    "PUBLISHED": "bg-success-muted text-success-muted-foreground",
    "HARVEST": "bg-warning-muted text-warning-muted-foreground",
    "HARVEST UX": "bg-primary/15 text-foreground",
    "MIGRATE": "bg-primary text-primary-foreground",
    "MIGRATED": "bg-[var(--success-muted)] text-[var(--success-muted-foreground)] ring-1 ring-success/40",
    "COMPARE": "bg-[var(--info-muted)] text-[var(--info-muted-foreground)] ring-1 ring-info/40",
    "KEEP": "bg-foreground text-background",
    "REVIEW": "bg-muted text-muted-foreground ring-1 ring-border",
    "ARCHIVE": "bg-muted text-muted-foreground ring-1 ring-border",
    "CONSOLIDATE": "bg-[var(--warning-muted)] text-[var(--warning-muted-foreground)] ring-1 ring-warning/40",
  };
  return <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold tracking-wide ${map[action] || "bg-muted text-muted-foreground"}`}>{action}</span>;
}

export function CumulativePlan() {
  const maxC = Math.max(...MONTHS.map(m => m.c));
  return (
    <div className="min-h-screen bg-background text-foreground">
      <EstateNoteHeader
        title="Cumulative plan"
        description="Planning notes. NOT A LIVE INVENTORY. These repository and project counts are not rechecked."
        links={[
          { href: "/monitor/estate", label: "Estate Hub" },
          { href: platformHref("/"), label: "Platform Console" },
        ]}
      />
      <div className="border-b bg-card">
        <div className="px-4 py-4 lg:px-6">
          <div className="flex flex-wrap items-start justify-between gap-6">
            <div className="max-w-[760px]">
              <div className="inline-flex items-center gap-2 rounded-full bg-foreground px-3 py-1 text-[11px] font-semibold tracking-wide text-background">
                CUMULATIVE PLAN — PLANNING NOTES · NOT A LIVE INVENTORY
              </div>
              <p className="mt-3 font-display text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
                We didn&apos;t start last week.
                <span className="block text-muted-foreground">One monorepo to finish. 58 repos archived.</span>
              </p>
              <p className="mt-3 text-sm leading-6 text-muted-foreground">
                This page records planning notes about GitHub repositories and Vercel projects in{" "}
                <code className="rounded bg-muted px-1.5 py-0.5 text-sm leading-6 font-medium">SpineInnovTech</code>. It does not recheck those inventories. The working product stays in{" "}
                <span className="font-semibold text-foreground">spineworkspace-live</span>.
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                <Button asChild size="sm">
                  <Link href="/monitor/estate">Estate Hub</Link>
                </Button>
                <Button asChild variant="outline" size="sm">
                  <a href="https://dev.spineworkspace.com" target="_blank" rel="noreferrer">dev.spineworkspace.com</a>
                </Button>
                <Button asChild variant="outline" size="sm">
                  <a href="https://github.com/SpineInnovTech" target="_blank" rel="noreferrer">GitHub organization</a>
                </Button>
              </div>
            </div>
            <div className="shrink-0 rounded-lg border border-border bg-background p-4">
              <div className={recordTitleClass}>Recorded notes · not rechecked</div>
              <div className="mt-2 grid grid-cols-3 gap-2 text-center">
                <div className="rounded-lg bg-card px-3 py-3 ring-1 ring-border">
                  <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">GitHub repos</div>
                  <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-foreground">59</div>
                  <div className="text-[11px] text-muted-foreground">~1.4 GB total</div>
                </div>
                <div className="rounded-lg bg-card px-3 py-3 ring-1 ring-border">
                  <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Vercel projects</div>
                  <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-foreground">71</div>
                  <div className="text-[11px] text-muted-foreground">~15 recorded addresses</div>
                </div>
                <div className="rounded-lg bg-foreground px-3 py-3 text-background">
                  <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-background/70">Main repo</div>
                  <div className="mt-1 font-mono text-lg font-semibold tabular-nums">5,390</div>
                  <div className="text-[11px] text-background/75">commits · 355 MB</div>
                </div>
              </div>
              <div className="mt-2 grid grid-cols-3 gap-2 text-center">
                <div className="rounded-lg bg-card px-3 py-2 ring-1 ring-border">
                  <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">PRs merged</div>
                  <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-foreground">680</div>
                </div>
                <div className="rounded-lg bg-card px-3 py-2 ring-1 ring-border">
                  <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Active days</div>
                  <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-foreground">229</div>
                </div>
                <div className="rounded-lg bg-card px-3 py-2 ring-1 ring-border">
                  <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Peak month</div>
                  <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-foreground">Oct 1,786</div>
                </div>
              </div>
              <div className="mt-3 text-center text-sm leading-6 text-muted-foreground">Peak day 2026-10-03 — 261 commits · 52-day streak</div>
            </div>
          </div>

          <div className="mt-6 rounded-lg border border-border bg-background p-4">
            <div className="flex items-center justify-between">
              <div className={recordTitleClass}>Commits per month — spineworkspace-live (the monorepo)</div>
              <div className="text-sm leading-6 text-muted-foreground">Dec 63 · Jan 8 · Feb 45 · Mar 313 · Apr 637 · May 124 · Jun 588 · Jul 526 · Aug 416 · Sep 755 · Oct 1,786 · Nov 200</div>
            </div>
            <div className="mt-3 flex items-end gap-1.5">
              {MONTHS.map(m => (
                <div key={m.m} className="flex flex-1 flex-col items-center gap-1.5">
                  <div className="w-full rounded-t-lg bg-foreground transition-all" style={{ height: `${Math.max(6, (m.c / maxC) * 72)}px`, opacity: m.m === "Oct" ? 1 : 0.85 }} title={`${m.m}: ${m.c}`} />
                  <span className={`text-[11px] font-medium ${m.m === "Oct" ? "text-foreground font-bold" : "text-muted-foreground"}`}>{m.m}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div className="px-4 py-4 lg:px-6">
        {/* ── Full GitHub estate — 59 repos ── */}
        <div className="rounded-lg border border-border bg-card p-4 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="text-sm font-semibold leading-6 tracking-tight text-foreground">Full GitHub estate — 59 repos (but build in 1)</h2>
              <p className="mt-1 max-w-[760px] text-sm leading-6 text-muted-foreground">
                <span className="font-semibold text-foreground">Every repo mapped — so we can archive with confidence, not harvest with delay.</span> The 10 months of work is scattered across 59 repos, but the product is in one: spineworkspace-live. The rest are archive/reference. Don&apos;t let harvesting delay workbench completion.
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <span className="rounded-full bg-foreground px-2.5 py-1 text-[11px] font-semibold text-background">59 repos</span>
              <span className="rounded-full bg-card px-2.5 py-1 text-[11px] font-semibold text-foreground ring-1 ring-border">~1.4 GB</span>
              <span className="rounded-full bg-[var(--success-muted)] px-2.5 py-1 text-[11px] font-semibold text-[var(--success-muted-foreground)] ring-1 ring-success/40">1 published</span>
              <span className="rounded-full bg-[var(--warning-muted)] px-2.5 py-1 text-[11px] font-semibold text-[var(--warning-muted-foreground)] ring-1 ring-warning/40">6 large (80+ MB)</span>
            </div>
          </div>

          <div className="mt-5 space-y-4">
            {GITHUB_ESTATE.map(group => (
              <div key={group.cat} className="rounded-lg border border-border bg-background p-4">
                <div className={`inline-flex rounded-full px-3 py-1 text-[11px] font-bold tracking-wide ${group.color}`}>{group.cat} · {group.repos.length}</div>
                <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2">
                  {group.repos.map(r => (
                    <div key={r.name} className="flex gap-3 rounded-lg border border-border bg-card p-4 shadow-sm">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-sm font-semibold leading-6 tracking-tight text-foreground">{r.name}</span>
                          <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">{r.size}</span>
                          <span className="shrink-0 rounded-full bg-card px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground ring-1 ring-border">{r.lang}</span>
                        </div>
                        <div className="mt-1 text-sm leading-6 text-muted-foreground">{r.note}</div>
                      </div>
                      <div className="shrink-0 self-start"><ActionBadge action={r.action} /></div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>

          <div className="mt-4 rounded-lg bg-foreground p-4 text-background">
            <div className="text-sm font-semibold leading-6 tracking-tight">The rule: build in one place, archive the rest</div>
            <div className="mt-1 text-sm leading-6 text-background/80">
              <span className="font-medium">spineworkspace-live</span> is the only repo where new code ships. Everything else is either <span className="font-medium">published</span> (design-system) or <span className="font-medium">archived with provenance</span> (README redirect). No harvesting — it delays workbench completion. Only revisit an archived repo if the main product is blocked.
            </div>
          </div>
        </div>

        {/* ── Vercel estate — 71 projects ── */}
        <div className="mt-6 rounded-lg border border-border bg-card p-4 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="text-sm font-semibold leading-6 tracking-tight text-foreground">Vercel estate — 71 projects</h2>
              <p className="mt-1 max-w-[760px] text-sm leading-6 text-muted-foreground">
                <span className="font-semibold text-foreground">Every Vercel project in spineinnovtech-4270.</span> ~15 have recorded production addresses; the rest are consolidated, deprecated, or experiments. The Estate Hub is the front door — not a migration.
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <span className="rounded-full bg-foreground px-2.5 py-1 text-[11px] font-semibold text-background">71 projects</span>
              <span className="rounded-full bg-[var(--success-muted)] px-2.5 py-1 text-[11px] font-semibold text-[var(--success-muted-foreground)] ring-1 ring-success/40">~15 recorded</span>
              <span className="rounded-full bg-muted px-2.5 py-1 text-[11px] font-semibold text-muted-foreground ring-1 ring-border">~56 consolidated</span>
            </div>
          </div>
          <div className="mt-4 grid grid-cols-1 gap-2 md:grid-cols-2">
            {VERCEL_PROJECTS.map(p => (
              <div key={p.name} className={`flex gap-3 rounded-lg border p-4 ${p.status === "PRIMARY" ? "bg-foreground text-background border-foreground" : "border-border bg-card"}`}>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className={`truncate text-sm font-semibold leading-6 tracking-tight ${p.status === "PRIMARY" ? "text-background" : "text-foreground"}`}>{p.name}</span>
                    <span className={`shrink-0 rounded-full px-1.5 py-0.5 text-[11px] font-bold ${p.status === "PRIMARY" ? "bg-card text-foreground" : "bg-muted text-muted-foreground ring-1 ring-border"}`}>{p.status}</span>
                  </div>
                  <div className={`mt-0.5 truncate text-sm leading-6 ${p.status === "PRIMARY" ? "text-background/75" : "text-muted-foreground"}`}>{p.url}</div>
                  <div className={`mt-1 text-sm leading-6 ${p.status === "PRIMARY" ? "text-background/75" : "text-muted-foreground"}`}>{p.note}</div>
                </div>
              </div>
            ))}
          </div>
          <div className="mt-3 text-sm leading-6 text-muted-foreground">Full list: <Button asChild variant="link" className="h-auto px-0 text-sm leading-6"><Link href="/monitor/estate">Estate Hub</Link></Button> lists recorded addresses and sources. It does not measure health or visitors.</div>
        </div>

        {/* ── What’s published vs what’s missing ── */}
        <div className="mt-6 grid grid-cols-12 gap-4">
          <div className="col-span-12 lg:col-span-5">
            <div className="h-full rounded-lg border border-border bg-card p-4 shadow-sm">
              <h2 className="text-sm font-semibold leading-6 tracking-tight text-foreground">What&apos;s published — design system v1.0</h2>
              <p className="mt-1 text-sm leading-6 text-muted-foreground">The workbench visual language is not a Figma file. It&apos;s a shipped package with tokens, components, and governance.</p>
              <div className="mt-4 space-y-3">
                <div className="rounded-lg border border-border bg-background p-4">
                  <div className="text-sm font-semibold leading-6 tracking-tight text-foreground">Foundation — --iw-* tokens</div>
                  <div className="mt-1 grid grid-cols-3 gap-2 text-[11px]">
                    <div className="rounded-lg bg-card p-2 ring-1 ring-border"><div className="font-semibold text-foreground">Surfaces</div><div className="text-muted-foreground">bg-primary #F3F6F9, card #FFF, sunken #F3F4F6</div></div>
                    <div className="rounded-lg bg-card p-2 ring-1 ring-border"><div className="font-semibold text-foreground">Brand</div><div className="text-muted-foreground">primary #0176D3, navy #032D60, spine #1BA784</div></div>
                    <div className="rounded-lg bg-card p-2 ring-1 ring-border"><div className="font-semibold text-foreground">Status</div><div className="text-muted-foreground">warning/info/success/danger fills + text</div></div>
                  </div>
                </div>
                <div className="rounded-lg border border-border bg-background p-4">
                  <div className="text-sm font-semibold leading-6 tracking-tight text-foreground">Core primitives (47)</div>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {["Button", "Card", "Dialog", "Tabs", "Select", "Avatar", "Progress", "ScrollArea", "Dropdown", "Switch", "Checkbox", "Separator", "Toast", "Label"].map(c => (
                      <span key={c} className="rounded-full bg-card px-2 py-0.5 text-[11px] font-medium text-foreground ring-1 ring-border">{c}</span>
                    ))}
                    <span className="rounded-full bg-foreground px-2 py-0.5 text-[11px] font-medium text-background">+33 more</span>
                  </div>
                </div>
                <div className="rounded-lg border border-border bg-background p-4">
                  <div className="text-sm font-semibold leading-6 tracking-tight text-foreground">Business-context components</div>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {["EntityCard", "Field", "KPI", "WorkItem", "EvidenceRef", "EventTimeline", "Twin proposal", "Approval", "Verification receipt"].map(c => (
                      <span key={c} className="rounded-full bg-card px-2 py-0.5 text-[11px] font-medium text-foreground ring-1 ring-border">{c}</span>
                    ))}
                  </div>
                </div>
                <div className="rounded-lg bg-foreground p-4 text-background">
                  <div className="text-sm font-semibold leading-6 tracking-tight">Twin interaction grammar</div>
                  <div className="mt-1 text-sm leading-6 text-background/80">Invocation → context assembly → proposal → approval → verification receipt. Platform governance badges/banners. One Access / connector / grant surfaces.</div>
                </div>
              </div>
              <div className="mt-3 text-sm leading-6 text-muted-foreground">Package: <code className="rounded bg-muted px-1 py-0.5">SpineInnovTech/design-system</code> · Public · Updated 2026-11-03</div>
            </div>
          </div>

          <div className="col-span-12 lg:col-span-7">
            <div className="h-full rounded-lg border border-border bg-card p-4 shadow-sm">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold leading-6 tracking-tight text-foreground">What&apos;s missing — gap register (29 gaps)</h2>
                <span className="rounded-full bg-[var(--warning-muted)] px-2.5 py-1 text-[11px] font-semibold text-[var(--warning-muted-foreground)] ring-1 ring-warning/40">5 open critical/high · 6 closed · 3 verified</span>
              </div>
              <p className="mt-1 text-sm leading-6 text-muted-foreground">Every gap was checked by reading the file it names. “Presence of code is not proof.” Re-survey 2026-11-03 against <code className="rounded bg-muted px-1 py-0.5 text-[11px]">696a650a</code>.</p>
              <div className="mt-4 max-h-[520px] space-y-1.5 overflow-auto pr-1">
                {GAPS.map(g => {
                  const tone = g.status === "open" && (g.sev === "CRITICAL" || g.sev === "HIGH")
                    ? "amber"
                    : g.status === "closed" || g.status === "verified"
                      ? "emerald"
                      : "plain";
                  const titleTone = tone === "amber" ? "text-[var(--warning-muted-foreground)]" : tone === "emerald" ? "text-[var(--success-muted-foreground)]" : "text-foreground";
                  const noteTone = tone === "amber" ? "text-[var(--warning-muted-foreground)]" : tone === "emerald" ? "text-[var(--success-muted-foreground)]" : "text-muted-foreground";
                  return (
                  <div key={g.id} className={`flex gap-3 rounded-lg border p-4 ${tone === "amber" ? "bg-[var(--warning-muted)] border-warning/40" : tone === "emerald" ? "bg-[var(--success-muted)] border-success/40" : "bg-background"}`}>
                    <div className="shrink-0">
                      <div className="flex items-center gap-1.5">
                        <StatusDot status={g.status} />
                        <span className={`text-[11px] font-bold tracking-wide ${titleTone}`}>{g.id}</span>
                      </div>
                      <div className="mt-1"><SevBadge sev={g.sev} /></div>
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className={`text-sm font-semibold leading-6 tracking-tight ${titleTone}`}>{g.title}</div>
                      <div className={`mt-1 text-sm leading-6 ${noteTone}`}>{g.note}</div>
                    </div>
                    <div className={`shrink-0 rounded-full px-2 py-1 text-[11px] font-semibold uppercase tracking-wide ring-1 h-fit ${g.status === "closed" ? "bg-[var(--success-muted)] text-[var(--success-muted-foreground)] ring-success/40" : g.status === "verified" ? "bg-[var(--success-muted)] text-[var(--success-muted-foreground)] ring-success/40" : g.status === "open" ? "bg-[var(--warning-muted)] text-[var(--warning-muted-foreground)] ring-warning/40" : g.status === "partly" ? "bg-[var(--info-muted)] text-[var(--info-muted-foreground)] ring-info/40" : "bg-muted text-muted-foreground ring-border"}`}>{g.status}</div>
                  </div>
                  );
                })}
              </div>
              <div className="mt-3 text-sm leading-6 text-muted-foreground">Full register: <code className="rounded bg-muted px-1 py-0.5">docs/canonical/17-IMPLEMENTATION-ALIGNMENT-AND-GAP-REGISTER.md</code> (1,459 lines)</div>
            </div>
          </div>
        </div>

        {/* ── 11 phases ── */}
        <div className="mt-6 rounded-lg border border-border bg-card p-4 shadow-sm">
          <h2 className="text-sm font-semibold leading-6 tracking-tight text-foreground">11 phases — what each month actually built (spineworkspace-live)</h2>
          <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2 lg:grid-cols-3">
            {PHASES.map(ph => (
              <div key={ph.name} className="rounded-lg border border-border bg-background p-4">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold leading-6 tracking-tight text-foreground">{ph.name}</span>
                  <span className="rounded-full bg-card px-2 py-0.5 text-[11px] font-medium text-muted-foreground ring-1 ring-border">{ph.when} · {ph.commits}</span>
                </div>
                <div className="mt-1 text-sm leading-6 text-muted-foreground">{ph.note}</div>
              </div>
            ))}
          </div>
        </div>

        {/* ── Cumulative plan — 4 lanes ── */}
        <div className="mt-6 rounded-lg border border-border bg-card p-4 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="text-sm font-semibold leading-6 tracking-tight text-foreground">Cumulative plan — 3 lanes to workbench complete (focused)</h2>
              <p className="mt-1 max-w-[760px] text-sm leading-6 text-muted-foreground">
                Not a wishlist. Each step has an owner, a done-when, and a gap it closes. Build in <code className="rounded bg-muted px-1 py-0.5 text-[11px]">spineworkspace-live</code> only. Ship to Cloudflare. Verify with gates. <span className="font-semibold text-foreground">No harvesting — it delays the main product.</span>
              </p>
            </div>
            <div className="rounded-full bg-foreground px-3 py-1 text-[11px] font-semibold text-background">Target: Human + AI Workbench over the same Business Context Spine</div>
          </div>

          <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-3">
            {CUMULATIVE_PLAN.map(lane => (
              <div key={lane.lane} className="rounded-lg border border-border bg-background p-4">
                <div className="rounded-lg bg-foreground p-4 text-background">
                  <div className="text-sm font-semibold leading-6 tracking-tight">{lane.lane}</div>
                </div>
                <p className="mt-3 text-sm leading-6 text-muted-foreground">{lane.why}</p>
                <div className="mt-4 space-y-3">
                  {lane.steps.map(s => (
                    <div key={s.what} className="rounded-lg border border-border bg-card p-4 shadow-sm">
                      <div className="text-sm font-semibold leading-6 tracking-tight text-foreground">{s.what}</div>
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        <span className="rounded-full bg-foreground px-2 py-0.5 text-[11px] font-medium text-background">{s.owner}</span>
                        <span className="rounded-full bg-card px-2 py-0.5 text-[11px] font-medium text-muted-foreground ring-1 ring-border">{s.gap}</span>
                      </div>
                      <div className="mt-2 rounded-lg bg-background p-4 text-sm leading-6 text-muted-foreground">
                        <span className="font-semibold text-foreground">Done when:</span> {s.doneWhen}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>

          <div className="mt-6 grid grid-cols-1 gap-3 md:grid-cols-3">
            <div className="rounded-lg border border-border bg-card p-4 shadow-sm">
              <div className={recordTitleClass}>How we&apos;ll know it&apos;s real</div>
              <ul className="mt-2 space-y-1.5 text-sm leading-6 text-foreground">
                <li className="flex gap-2"><span className="text-success-muted-foreground">✓</span> <span><code className="rounded bg-muted px-1 py-0.5 text-[11px]">verify:gateway-bindings</code> green on every PR</span></li>
                <li className="flex gap-2"><span className="text-success-muted-foreground">✓</span> <span><code className="rounded bg-muted px-1 py-0.5 text-[11px]">verify:spine-schema</code> + <code className="rounded bg-muted px-1 py-0.5 text-[11px]">verify:intelligence-govern</code> green</span></li>
                <li className="flex gap-2"><span className="text-success-muted-foreground">✓</span> <span>Second-tenant denial receipt (not just first-tenant happy path)</span></li>
                <li className="flex gap-2"><span className="text-success-muted-foreground">✓</span> <span>Public-path 200 on domain-scoped reads with real founder grant</span></li>
              </ul>
            </div>
            <div className="rounded-lg border border-border bg-card p-4 shadow-sm">
              <div className={recordTitleClass}>What we will NOT do</div>
              <ul className="mt-2 space-y-1.5 text-sm leading-6 text-foreground">
                <li className="flex gap-2"><span className="text-muted-foreground">—</span> <span>Redesign Capability → Governance → Hermes (strongest part, per canon §5)</span></li>
                <li className="flex gap-2"><span className="text-muted-foreground">—</span> <span>Rename DepartmentWorkbench (hostname/CORS, 315 files — bad trade)</span></li>
                <li className="flex gap-2"><span className="text-muted-foreground">—</span> <span>Build facades for elegance — only where evidence shows repeated traversal</span></li>
                <li className="flex gap-2"><span className="text-muted-foreground">—</span> <span>Mistake describing the system for building it (Jun/Aug lesson)</span></li>
              </ul>
            </div>
            <div className="rounded-lg bg-foreground p-4 text-background">
              <div className="text-sm font-semibold leading-6 tracking-tight text-background">The invariant</div>
              <div className="mt-2 text-sm font-medium leading-6">Shared business reality; separate participant continuity; governed promotion between scopes.</div>
              <div className="mt-2 text-sm leading-6 text-background/80">Humans and AI operate over the same Business Context Spine. They receive different projections. They retain separate continuity. Nothing crosses except by governed promotion.</div>
              <div className="mt-3 text-sm font-medium leading-6 text-background/75">Humans govern. AI helps. Spine preserves continuity.</div>
            </div>
          </div>
        </div>

        {/* ── What 10 months can do — focused ── */}
        <div className="mt-6 rounded-lg border border-border bg-card p-4 shadow-sm">
          <h2 className="text-sm font-semibold leading-6 tracking-tight text-foreground">What 10 months of work means — focus, not harvest</h2>
          <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
            <div className="rounded-lg border border-border bg-background p-4">
              <div className="text-sm font-semibold leading-6 tracking-tight text-foreground">Don&apos;t rebuild — route</div>
              <div className="mt-1 text-sm leading-6 text-muted-foreground">Estate Hub makes 71 Vercel projects feel like one product. Every surface stays where it is; users discover workbenches in one place and deep-link out. Zero migration, zero delay.</div>
            </div>
            <div className="rounded-lg border border-border bg-background p-4">
              <div className="text-sm font-semibold leading-6 tracking-tight text-foreground">Don&apos;t harvest — build</div>
              <div className="mt-1 text-sm leading-6 text-muted-foreground">The 58 other repos are archive. Only revisit one if the main product is blocked. Harvesting delays workbench completion. Build new with --iw-* tokens.</div>
            </div>
            <div className="rounded-lg border border-border bg-background p-4">
              <div className="text-sm font-semibold leading-6 tracking-tight text-foreground">Design system is the moat</div>
              <div className="mt-1 text-sm leading-6 text-muted-foreground">v1.0 published. Every new workbench uses --iw-* tokens, not new colors. The 59 repos had 59 palettes; now there&apos;s one. Use it.</div>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button asChild size="sm">
              <Link href="/monitor/estate">Back to Estate Hub</Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href="/monitor/estate/intelligence">Intelligence</Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href="/monitor/estate/capabilities">Capabilities</Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href="/monitor/estate/pricing">Pricing</Link>
            </Button>
          </div>
        </div>

        <div className="mt-6 text-center text-sm leading-6 text-muted-foreground">
          SpineWorkspace — Human Workbench + AI Workbench + Shared Business Context + Separate Continuity + Governed Execution · 59 repos · 71 Vercel projects · Canon 2026-08-31 · Re-survey 2026-11-03 · Full org verified 2026-11-04
        </div>
      </div>
    </div>
  );
}
