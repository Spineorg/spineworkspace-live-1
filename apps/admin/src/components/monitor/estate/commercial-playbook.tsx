"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@spineworkspace/design-system/primitives";

import { recordTitleClass } from "@/lib/typography";
import { EstateNoteHeader } from "./estate-note-header";
import { platformHref } from "@/lib/app-origins";

// Commercial portfolio - grouped by monetization potential, not hosting
const PORTFOLIO = [
  {
    id: "suite",
    label: "The Suite",
    tag: "Sell as one product",
    count: 19,
    revenue: "Primary",
    color: "emerald",
    description: "19 recorded Cloudflare addresses. This page does not measure traffic.",
    items: [
      { name: "SpineWorkspace App", url: "app.spineworkspace.com", visitors: 5286, price: "$49-199/seat", buyer: "CS / Ops teams", readiness: 85, note: "Recorded product address. Billing is not measured here." },
      { name: "16 Workflow Pages", url: "*.spineworkspace.com", visitors: 4045, price: "Included in suite", buyer: "All 13 domains", readiness: 90, note: "Already routing. Gate with entitlements." },
      { name: "SpineWorkspace.com", url: "spineworkspace.com", visitors: 4045, price: "Marketing", buyer: "Inbound", readiness: 95, note: "Keep as is. Add pricing + checkout." },
    ],
    action: "Add Stripe + Descope entitlements to spineworkspace-web Worker. One billing integration covers all 19.",
    effort: "2-3 days",
  },
  {
    id: "workbenches",
    label: "Human Workbenches",
    tag: "Highest willingness to pay",
    count: 4,
    revenue: "$2k-10k ACV each",
    color: "violet",
    description: "4 Lovable/Firebase workbenches with real UX. Customers pay for these — they're the 'jobs to be done'.",
    items: [
      { name: "Customer Success Workbench", url: "cs.spineworkspace.com", visitors: 0, price: "$99-299/mo", buyer: "CS leaders", readiness: 60, note: "Lovable UX is good. Wrap with auth + billing, keep hosted there." },
      { name: "Business Cockpit", url: "business-cockpit.spineworkspace.com", visitors: 0, price: "$149-499/mo", buyer: "Founders / COOs", readiness: 55, note: "Executive dashboard. High ACV. Needs tenant isolation." },
      { name: "TwinSpace", url: "twinspace.spineworkspace.com", visitors: 98, price: "$49-199/mo", buyer: "AI-forward teams", readiness: 40, note: "Recorded address. Availability is not checked here." },
      { name: "IntegrateWise Ops", url: "ops.integratewise.ai", visitors: 0, price: "$199-599/mo", buyer: "Ops / RevOps", readiness: 50, note: "Separate CF account. Keep separate, bill via gateway." },
    ],
    action: "Don't rebuild. Add gateway auth in front (Cloudflare Access or Descope). Bill via Stripe, proxy to Lovable origin.",
    effort: "1 week per workbench",
  },
  {
    id: "incubate",
    label: "Incubate & Harvest",
    tag: "Future suite features",
    count: 7,
    revenue: "R&D",
    color: "amber",
    description: "Vercel experiments with zero traffic. Don't sell — harvest patterns into the Suite.",
    items: [
      { name: "SpineWorkOS / SpineOS", url: "spineworkos.vercel.app", visitors: 0, price: "—", buyer: "Internal", readiness: 30, note: "OS shell experiments. Extract layout patterns." },
      { name: "Customer Zero", url: "zerocustomer.spineworkspace.com", visitors: 0, price: "—", buyer: "Design partner", readiness: 35, note: "Keep as design-partner tenant, not product." },
      { name: "Organization Memory", url: "org-memory.spineworkspace.com", visitors: 0, price: "Add-on $29/mo", buyer: "All suite customers", readiness: 45, note: "Continuity is differentiator. Ship as suite add-on." },
      { name: "IntegrateWise Branding", url: "integratewise-branding", visitors: 0, price: "—", buyer: "—", readiness: 20, note: "Archive. Branding done." },
    ],
    action: "No billing. Use as pattern library. When a view is validated, rebuild it in spineworkspace-live (Tier 2) and ship to Cloudflare.",
    effort: "Ongoing harvest",
  },
];

const PATHS = [
  {
    id: "standalone",
    title: "Path A — Standalone",
    subtitle: "Fastest to revenue",
    time: "This week",
    cost: "$0 code merge",
    bestFor: "Prove willingness to pay",
    steps: [
      "Keep every deployment where it is (Cloudflare, Vercel, Lovable, Firebase)",
      "Add Descope auth + Stripe checkout to each workbench origin (1 env var each)",
      "Set price per workbench: CS $99, Cockpit $149, TwinSpace $49",
      "Sell separately. No SSO, no bundle. Just 4 Stripe products.",
    ],
    pros: ["Live in days", "No engineering risk", "Tests pricing independently"],
    cons: ["4 logins for customer", "No bundle leverage", "Churn risk"],
    verdict: "Do this for 30 days to get first $10k MRR and learn pricing.",
  },
  {
    id: "gateway",
    title: "Path B — Gateway Bundle",
    subtitle: "Best commercial model",
    time: "2-3 weeks",
    cost: "$0 code merge",
    bestFor: "Scale to $100k MRR",
    steps: [
      "Deploy one Cloudflare Worker as gateway: gateway.spineworkspace.com",
      "Gateway handles: Descope SSO → entitlement check → Stripe billing → proxy to origin",
      "Customer logs in once, sees all workbenches they paid for. Origins stay separate.",
      "Sell as suite: Starter $199 (App + 3 workbenches), Pro $499 (all), Enterprise custom",
    ],
    pros: ["One login, one bill", "Bundle pricing power", "Origins stay separate — zero merge"],
    cons: ["Gateway is new infra", "Needs entitlement mapping"],
    verdict: "This is the commercial architecture. Standalone proves it, Gateway scales it.",
  },
  {
    id: "harvest",
    title: "Path C — Gradual Harvest",
    subtitle: "Long-term moat",
    time: "3-6 months",
    cost: "Rebuild in spineworkspace-live",
    bestFor: "Single codebase at scale",
    steps: [
      "Keep Gateway (Path B) running — customers never notice migration",
      "Pick best Lovable view each sprint, rebuild in packages/workbenches (this repo)",
      "Ship rebuilt view to Cloudflare, flip gateway route from Lovable → Cloudflare origin",
      "After 6 months, Lovable origins are empty — decommission, now truly unified",
    ],
    pros: ["Ends with one codebase", "Zero downtime migration", "Customers see continuous improvement"],
    cons: ["Slowest", "Requires product velocity"],
    verdict: "Start after Gateway is live. Harvest is optimization, not prerequisite.",
  },
];

export function CommercialPlaybook() {
  const [activePath, setActivePath] = useState("gateway");
  const [expandedGroup, setExpandedGroup] = useState<string | null>("suite");

  return (
    <div className="min-h-screen bg-background text-foreground">
      <EstateNoteHeader
        title="Commercial Playbook"
        description="Planning notes · traffic and revenue are not measured. Recorded addresses stay where they are."
        links={[
          { href: "/monitor/estate", label: "Estate Hub" },
          { href: platformHref("/"), label: "Platform Console" },
        ]}
      />

      {/* Hero — the answer */}
      <div className="px-4 py-4 lg:px-6">
        <div className="max-w-[760px]">
          <div className="inline-flex items-center gap-2 rounded-full border border-warning/40 bg-warning/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-[var(--warning-muted-foreground)]">
            <span className="h-1.5 w-1.5 rounded-full bg-warning" />
            You don&apos;t need to merge. You need a gateway.
          </div>
          <p className="mt-4 font-display text-balance text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
            Keep 30 apps where they are.
            <br />
            <span className="text-muted-foreground">Sell them as one product.</span>
          </p>
          <p className="mt-4 max-w-[640px] text-sm leading-6 text-muted-foreground">
            The recorded catalog lists 19 Cloudflare addresses and 4 Lovable workbench addresses. This page does not measure traffic or revenue. Merging codebases is a separate decision from how those addresses are linked.
          </p>
          <div className="mt-6 flex flex-wrap gap-2">
            <Button asChild size="sm">
              <a href="#paths">See 3 paths</a>
            </Button>
            <Button asChild variant="outline" size="sm">
              <a href="#portfolio">Portfolio breakdown</a>
            </Button>
            <span className="inline-flex items-center rounded-full border border-border px-3 py-2 text-[11px] text-muted-foreground">No code merge required</span>
          </div>
        </div>

        {/* Key metric */}
        <div className="mt-8 grid grid-cols-12 gap-3">
          <div className="col-span-12 md:col-span-8 rounded-lg border border-border bg-card p-4 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className={recordTitleClass}>What you have today</div>
                <div className="mt-2 flex flex-wrap gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-success/10 px-3 py-1.5 text-[11px] font-medium text-[var(--success-muted-foreground)] ring-1 ring-success/30">
                    19 listed · Cloudflare · traffic not measured
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-3 py-1.5 text-[11px] font-medium text-foreground ring-1 ring-primary/30">
                    4 workbench addresses · Lovable/Firebase · billing is not measured
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-muted px-3 py-1.5 text-[11px] font-medium text-muted-foreground ring-1 ring-border">
                    7 experiments · Vercel · harvest, don&apos;t sell
                  </span>
                </div>
              </div>
              <div className="text-right">
                <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Illustrative target, not measured revenue</div>
                <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-foreground">7 days</div>
                <div className="text-sm leading-6 text-muted-foreground">Stripe on 4 workbenches, no gateway</div>
              </div>
            </div>
          </div>
          <div className="col-span-12 md:col-span-4 rounded-lg border border-warning/40 bg-warning/10 p-4">
            <div className="text-sm font-semibold leading-6 tracking-tight text-[var(--warning-muted-foreground)]">Founder decision</div>
            <div className="mt-2 text-sm leading-6 font-medium text-foreground">Don&apos;t rebuild Lovable UX. Wrap it, bill it, harvest it later.</div>
            <div className="mt-2 text-sm leading-6 text-muted-foreground">Lovable gave you validated views for free. Rebuilding them now is waste. Gateway lets you charge while you harvest at leisure.</div>
          </div>
        </div>
      </div>

      {/* Portfolio — grouped by commercial potential */}
      <div id="portfolio" className="px-4 py-4 lg:px-6">
        <div className="flex items-baseline justify-between gap-4">
          <h2 className={recordTitleClass}>Portfolio — grouped by how you sell it</h2>
          <span className="text-sm leading-6 text-muted-foreground">Recorded prices. Scores are not a current measurement.</span>
        </div>

        <div className="mt-4 grid grid-cols-12 gap-4">
          {PORTFOLIO.map((group) => (
            <div key={group.id} className="col-span-12 md:col-span-4">
              <button
                onClick={() => setExpandedGroup(expandedGroup === group.id ? null : group.id)}
                className={`group w-full text-left rounded-lg border p-4 text-left transition ${
                  expandedGroup === group.id ? "border-foreground bg-card" : "border-border bg-card hover:bg-accent"
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-bold uppercase tracking-[0.16em] ${
                      group.color === "emerald" ? "bg-success-muted text-success-muted-foreground ring-1 ring-success/30" :
                      group.color === "violet" ? "bg-primary/15 text-foreground ring-1 ring-primary/30" :
                      "bg-warning-muted text-warning-muted-foreground ring-1 ring-warning/40"
                    }`}>
                      {group.tag}
                    </div>
                    <div className="mt-2 font-display text-lg font-semibold tracking-tight text-foreground">{group.label}</div>
                    <div className="text-sm leading-6 text-muted-foreground">{group.count} surfaces · {group.revenue}</div>
                  </div>
                  <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-xs transition ${expandedGroup === group.id ? "border-foreground bg-foreground text-background" : "border-border bg-card text-muted-foreground"}`}>
                    {expandedGroup === group.id ? "−" : "+"}
                  </span>
                </div>
                <p className="mt-3 text-sm leading-6 text-muted-foreground">{group.description}</p>
                <div className="mt-3 flex items-center gap-2 text-sm leading-6">
                  <span className="font-medium text-muted-foreground">{group.effort}</span>
                  <span className="text-muted-foreground">·</span>
                  <span className="text-muted-foreground truncate">{group.action.slice(0, 48)}…</span>
                </div>
              </button>

              {expandedGroup === group.id && (
                <div className="mt-3 space-y-2">
                  {group.items.map((item) => (
                    <div key={item.name} className="rounded-lg border border-border bg-card p-4 shadow-sm">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-sm leading-6 font-medium text-foreground truncate">{item.name}</div>
                          <div className="truncate text-sm leading-6 text-muted-foreground">{item.url}</div>
                        </div>
                        <span className={`shrink-0 rounded-full px-2 py-1 text-[11px] font-semibold ${
                          item.readiness >= 80 ? "bg-success-muted text-success-muted-foreground" :
                          item.readiness >= 50 ? "bg-warning/15 text-[var(--warning-muted-foreground)]" :
                          "bg-muted text-muted-foreground"
                        }`}>
                          recorded {item.readiness}
                        </span>
                      </div>
                      <div className="mt-3 grid grid-cols-2 gap-2">
                        <div className="rounded-lg bg-card p-4">
                          <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Price</div>
                          <div className="mt-1 text-sm leading-6 font-medium text-foreground">{item.price}</div>
                        </div>
                        <div className="rounded-lg bg-card p-4">
                          <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Buyer</div>
                          <div className="mt-1 text-sm leading-6 font-medium text-foreground">{item.buyer}</div>
                        </div>
                      </div>
                      <div className="mt-2 text-sm leading-6 text-muted-foreground">{item.note}</div>
                    </div>
                  ))}
                  <div className="rounded-lg border border-border bg-card p-4 shadow-sm">
                    <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Next step</div>
                    <div className="mt-1 text-sm leading-6 text-muted-foreground">{group.action}</div>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Three paths */}
      <div id="paths" className="px-4 py-4 lg:px-6">
        <h2 className={recordTitleClass}>Three paths — pick one, don&apos;t merge</h2>
        <p className="mt-2 max-w-[720px] text-sm leading-6 text-muted-foreground">
          All three keep codebases separate. Difference is how customers experience them: 4 logins (A), 1 login via gateway (B), or 1 codebase eventually (C). Start with A, graduate to B, harvest to C.
        </p>

        <div className="mt-4 flex gap-2 overflow-x-auto pb-2">
          {PATHS.map((p) => (
            <Button
              key={p.id}
              type="button"
              size="sm"
              variant={activePath === p.id ? "default" : "ghost"}
              aria-pressed={activePath === p.id}
              onClick={() => setActivePath(p.id)}
            >
              {p.title}
            </Button>
          ))}
        </div>

        {PATHS.filter(p => p.id === activePath).map((path) => (
          <div key={path.id} className="mt-4 grid grid-cols-12 gap-4">
            <div className="col-span-12 lg:col-span-7 rounded-lg border border-border bg-card p-4 shadow-sm">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">{path.subtitle}</div>
                  <div className="mt-1 font-display text-xl font-semibold tracking-tight text-foreground">{path.title}</div>
                  <div className="mt-1 text-sm leading-6 text-muted-foreground">Best for: {path.bestFor}</div>
                </div>
                <div className="flex gap-2">
                  <span className="rounded-full bg-foreground px-3 py-1.5 text-[11px] font-semibold text-background">{path.time}</span>
                  <span className="rounded-full border border-border bg-muted px-3 py-1.5 text-[11px] font-medium text-muted-foreground">{path.cost}</span>
                </div>
              </div>

              <ol className="mt-6 space-y-3">
                {path.steps.map((step, i) => (
                  <li key={i} className="flex gap-3">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-foreground text-[11px] font-bold text-background">{i + 1}</span>
                    <span className="pt-0.5 text-sm leading-6 text-muted-foreground">{step}</span>
                  </li>
                ))}
              </ol>

              <div className="mt-6 rounded-lg border border-warning/40 bg-warning/10 p-4">
                <div className="text-sm font-semibold leading-6 tracking-tight text-[var(--warning-muted-foreground)]">Verdict</div>
                <div className="mt-1 text-sm leading-6 text-muted-foreground">{path.verdict}</div>
              </div>
            </div>

            <div className="col-span-12 lg:col-span-5 space-y-4">
              <div className="rounded-lg border border-border bg-card p-4 shadow-sm">
                <div className="text-sm font-semibold leading-6 tracking-tight text-[var(--success-muted-foreground)]">Pros</div>
                <ul className="mt-3 space-y-2">
                  {path.pros.map((pro) => (
                    <li key={pro} className="flex gap-2 text-sm leading-6 text-muted-foreground">
                      <span className="text-success-muted-foreground">✓</span> {pro}
                    </li>
                  ))}
                </ul>
              </div>
              <div className="rounded-lg border border-border bg-card p-4 shadow-sm">
                <div className={recordTitleClass}>Cons</div>
                <ul className="mt-3 space-y-2">
                  {path.cons.map((con) => (
                    <li key={con} className="flex gap-2 text-sm leading-6 text-muted-foreground">
                      <span className="text-muted-foreground">—</span> {con}
                    </li>
                  ))}
                </ul>
              </div>
              <div className="rounded-lg border border-border bg-card p-4 shadow-sm">
                <div className={recordTitleClass}>What you need to build</div>
                <div className="mt-3 space-y-2 text-sm leading-6 text-muted-foreground">
                  {path.id === "standalone" && (
                    <>
                      <div>• Stripe products (4) + Descope project (1) — no code</div>
                      <div>• Add 2 env vars to each origin: <code className="rounded bg-muted px-1 py-0.5 text-muted-foreground">DESCOPE_PROJECT_ID</code> + <code className="rounded bg-muted px-1 py-0.5 text-muted-foreground">STRIPE_PRICE_ID</code></div>
                      <div>• Gate routes with middleware — 20 lines per app</div>
                    </>
                  )}
                  {path.id === "gateway" && (
                    <>
                      <div>• One Cloudflare Worker: <code className="rounded bg-muted px-1 py-0.5 text-muted-foreground">gateway.spineworkspace.com</code></div>
                      <div>• Descope SSO + entitlement table (D1 or Neon) + Stripe billing</div>
                      <div>• Proxy table: path → origin (Lovable, Vercel, Workers)</div>
                      <div>• Customer sees one nav, one bill — origins stay separate</div>
                    </>
                  )}
                  {path.id === "harvest" && (
                    <>
                      <div>• Gateway already live (Path B) — customers unaffected</div>
                      <div>• Each sprint: pick one Lovable view → rebuild in <code className="rounded bg-muted px-1 py-0.5 text-muted-foreground">packages/workbenches</code></div>
                      <div>• Ship to Cloudflare, flip gateway route — zero downtime</div>
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>
        ))}

        <div className="mt-4 flex flex-wrap gap-2">
          <span className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5 text-[11px] text-muted-foreground">
            <span className="h-2 w-2 rounded-full bg-success-muted-foreground" /> Recommended: A → B → C
          </span>
          <span className="inline-flex items-center rounded-full border border-border px-3 py-1.5 text-[11px] text-muted-foreground">Start with A this week, B next sprint, C over quarters</span>
        </div>
      </div>

      {/* Minimal checklist to charge */}
      <div className="px-4 py-4 lg:px-6">
        <div className="grid grid-cols-12 gap-4">
          <div className="col-span-12 lg:col-span-7 rounded-lg border border-border bg-card p-4 shadow-sm">
            <h3 className="text-sm font-semibold leading-6 tracking-tight text-foreground">Illustrative checklist — nothing here is recorded as complete</h3>
            <p className="mt-1 text-sm leading-6 text-muted-foreground">These are planning notes. This page does not read auth, billing, or entitlement state.</p>

            <div className="mt-5 space-y-3">
              {[
                { title: "1. Auth gate", desc: "One access project in front of each origin is a planning note, not a recorded setup.", done: false },
                { title: "2. Stripe product", desc: "Prices below are examples. This page does not read Stripe products.", done: false },
                { title: "3. Entitlement check", desc: "A subscription check is not wired by this page.", done: false },
                { title: "4. Tenant header", desc: "Passing a tenant header from the gateway is a separate contract. This page does not confirm it.", done: false },
              ].map((item) => (
                <div key={item.title} className="flex gap-3 rounded-lg border border-border bg-card p-4 shadow-sm">
                  <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs ${item.done ? "bg-success-muted text-success-muted-foreground" : "bg-muted text-muted-foreground border border-border"}`}>
                    {item.done ? "✓" : "○"}
                  </span>
                  <div>
                    <div className="text-sm leading-6 font-medium text-foreground">{item.title}</div>
                    <div className="mt-1 text-sm leading-6 text-muted-foreground">{item.desc}</div>
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-4 rounded-lg border border-border bg-muted p-4 text-foreground">
              <div className={recordTitleClass}>What you DON&apos;T need</div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {["No DB merge", "No monorepo", "No rewrite", "No unified UI", "No migration"].map((t) => (
                  <span key={t} className="rounded-full bg-background px-2.5 py-1 text-[11px] font-medium text-foreground">{t}</span>
                ))}
              </div>
              <div className="mt-2 text-sm leading-6 text-muted-foreground">Those are Path C optimizations. They don&apos;t block revenue. Ship Path A/B first, harvest later.</div>
            </div>
          </div>

          <div className="col-span-12 lg:col-span-5 space-y-4">
            <div className="rounded-lg border border-border bg-card p-4 shadow-sm">
              <h4 className={recordTitleClass}>Pricing architecture</h4>
              <div className="mt-4 space-y-3">
                <div className="rounded-lg border border-border bg-card p-4 shadow-sm">
                  <div className="flex items-baseline justify-between">
                    <span className="text-sm font-semibold leading-6 tracking-tight text-foreground">Starter</span>
                    <span className="text-sm font-semibold leading-6 tracking-tight text-foreground">$199<span className="text-sm leading-6 font-normal text-muted-foreground">/mo</span></span>
                  </div>
                  <div className="mt-1 text-sm leading-6 text-muted-foreground">App + 1 workbench · 5 seats · for small CS teams</div>
                  <div className="mt-2 flex flex-wrap gap-1">
                    <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">App</span>
                    <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">CS Workbench</span>
                  </div>
                </div>
                <div className="rounded-lg border border-primary/30 bg-primary/10 p-4">
                  <div className="flex items-baseline justify-between">
                    <span className="text-sm font-semibold leading-6 tracking-tight text-foreground">Pro <span className="ml-1 rounded-full bg-primary px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-[0.16em] text-primary-foreground">Most popular</span></span>
                    <span className="text-sm font-semibold leading-6 tracking-tight text-foreground">$499<span className="text-sm leading-6 font-normal text-muted-foreground">/mo</span></span>
                  </div>
                  <div className="mt-1 text-sm leading-6 text-muted-foreground">All workbenches · 20 seats · for RevOps + CS</div>
                  <div className="mt-2 flex flex-wrap gap-1">
                    <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[11px] text-foreground">App</span>
                    <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[11px] text-foreground">CS</span>
                    <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[11px] text-foreground">Cockpit</span>
                    <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[11px] text-foreground">TwinSpace</span>
                    <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[11px] text-foreground">Ops</span>
                  </div>
                </div>
                <div className="rounded-lg border border-border bg-card p-4 shadow-sm">
                  <div className="flex items-baseline justify-between">
                    <span className="text-sm font-semibold leading-6 tracking-tight text-foreground">Enterprise</span>
                    <span className="text-sm font-semibold leading-6 tracking-tight text-foreground">Custom</span>
                  </div>
                  <div className="mt-1 text-sm leading-6 text-muted-foreground">All workbenches + SSO + SLA · for 100+ seat orgs</div>
                </div>
              </div>
              <div className="mt-3 text-sm leading-6 text-muted-foreground">Gateway enforces entitlements. Customer pays once, sees only what they bought. No per-workbench billing.</div>
            </div>

            <div className="rounded-lg border border-success/30 bg-success/10 p-4">
              <div className="text-sm font-semibold leading-6 tracking-tight text-[var(--success-muted-foreground)]">This week&apos;s action</div>
              <ol className="mt-3 space-y-2 text-sm leading-6 text-muted-foreground">
                <li className="flex gap-2"><span className="text-success-muted-foreground">1.</span> Create 4 Stripe products (30 min, no code)</li>
                <li className="flex gap-2"><span className="text-success-muted-foreground">2.</span> Add Descope gate to cs + business-cockpit (1 day)</li>
                <li className="flex gap-2"><span className="text-success-muted-foreground">3.</span> Put pricing on spineworkspace.com (this repo, 1 page)</li>
                <li className="flex gap-2"><span className="text-success-muted-foreground">4.</span> Sell to 3 design partners at $99 — learn, then build gateway</li>
              </ol>
              <div className="mt-4 flex gap-2">
                <Button asChild size="sm">
                  <Link href="/monitor/estate">View Estate Hub</Link>
                </Button>
                <Button asChild variant="outline" size="sm">
                  <a href="https://app.spineworkspace.com" target="_blank" rel="noreferrer">Open App</a>
                </Button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Footer */}
      <div className="border-t border-border py-4">
        <div className="px-4 lg:px-6">
          <div className="flex flex-wrap items-center justify-between gap-3 text-sm leading-6 text-muted-foreground">
            <span>SpineWorkspace Commercial Playbook · No merge required · Gateway architecture · Nov 2026</span>
            <span className="flex items-center gap-2">
              30 surfaces · 1 gateway · 1 bill
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
