"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@spineworkspace/design-system/primitives";

import { platformHref } from "@/lib/app-origins";
import { recordTitleClass } from "@/lib/typography";
import { EstateNoteHeader } from "./estate-note-header";

// 13 role-based workbenches — common shell, different AI capabilities
const ROLES = [
  {
    id: "founder",
    label: "Founder",
    shortLabel: "Founder",
    department: "Executive",
    primaryEntity: "Strategic Objective",
    personas: ["Founder", "CEO", "COO"],
    toolCount: 1,
    cognitiveCount: 2,
    totalCaps: 3,
    aiFeatures: ["Executive Brief", "Board Deck Prep"],
    commercialTier: "Enterprise",
    price: "$499/mo",
    readiness: 75,
    description: "Company performance, decisions, board prep",
  },
  {
    id: "sales",
    label: "Sales",
    shortLabel: "Sales",
    department: "Sales",
    primaryEntity: "Opportunity",
    personas: ["SDR", "AE", "VP Sales"],
    toolCount: 7,
    cognitiveCount: 3,
    totalCaps: 10,
    aiFeatures: ["Deal Risk (MEDDPICC)", "Pitch Personalize", "Forecast"],
    commercialTier: "Pro",
    price: "$149/mo",
    readiness: 90,
    description: "Pipeline, deal execution, forecasting",
  },
  {
    id: "customer-success",
    label: "Customer Success",
    shortLabel: "CS",
    department: "Customer Success",
    primaryEntity: "Account",
    personas: ["CSM", "TAM", "VP CS"],
    toolCount: 5,
    cognitiveCount: 4,
    totalCaps: 9,
    aiFeatures: ["Health Score", "Churn Predict", "QBR Draft", "Expansion Signals"],
    commercialTier: "Pro",
    price: "$199/mo",
    readiness: 85,
    description: "Retention, health, expansion",
  },
  {
    id: "support",
    label: "Support",
    shortLabel: "Support",
    department: "Support",
    primaryEntity: "Ticket",
    personas: ["Agent", "TSE", "Head Support"],
    toolCount: 3,
    cognitiveCount: 2,
    totalCaps: 5,
    aiFeatures: ["Draft Response", "Knowledge Search"],
    commercialTier: "Starter",
    price: "$99/mo",
    readiness: 80,
    description: "Ticket resolution, knowledge",
  },
  {
    id: "marketing",
    label: "Marketing",
    shortLabel: "Marketing",
    department: "Marketing",
    primaryEntity: "Campaign",
    personas: ["Specialist", "Campaign Mgr", "CMO"],
    toolCount: 2,
    cognitiveCount: 3,
    totalCaps: 5,
    aiFeatures: ["Content Generate", "Audience Segment", "Attribution"],
    commercialTier: "Pro",
    price: "$149/mo",
    readiness: 70,
    description: "Campaigns, content, attribution",
  },
  {
    id: "project-management",
    label: "Project Management",
    shortLabel: "Projects",
    department: "Delivery",
    primaryEntity: "Project",
    personas: ["PM", "Program Mgr", "PMO"],
    toolCount: 4,
    cognitiveCount: 2,
    totalCaps: 6,
    aiFeatures: ["Risk Forecast", "Resource Optimize"],
    commercialTier: "Pro",
    price: "$129/mo",
    readiness: 65,
    description: "Projects, delivery, resources",
  },
  {
    id: "business-operations",
    label: "Business Operations",
    shortLabel: "BizOps",
    department: "Operations",
    primaryEntity: "Process",
    personas: ["Ops Analyst", "COO", "Chief Staff"],
    toolCount: 3,
    cognitiveCount: 3,
    totalCaps: 6,
    aiFeatures: ["Process Mining", "Anomaly Detect", "Auto-triage"],
    commercialTier: "Enterprise",
    price: "$299/mo",
    readiness: 60,
    description: "Processes, automation, ops",
  },
  {
    id: "technology",
    label: "Technology",
    shortLabel: "Tech",
    department: "Engineering",
    primaryEntity: "Service",
    personas: ["Engineer", "PM", "VP Eng"],
    toolCount: 4,
    cognitiveCount: 3,
    totalCaps: 7,
    aiFeatures: ["Code Review", "Incident Diagnose", "Deploy Risk"],
    commercialTier: "Pro",
    price: "$199/mo",
    readiness: 75,
    description: "Services, delivery, reliability",
  },
  {
    id: "human-resources",
    label: "Human Resources",
    shortLabel: "HR",
    department: "People",
    primaryEntity: "Employee",
    personas: ["HR Spec", "Recruiter", "Head People"],
    toolCount: 3,
    cognitiveCount: 2,
    totalCaps: 5,
    aiFeatures: ["Candidate Match", "Attrition Predict"],
    commercialTier: "Starter",
    price: "$99/mo",
    readiness: 55,
    description: "People, hiring, retention",
  },
  {
    id: "finance",
    label: "Finance",
    shortLabel: "Finance",
    department: "Finance",
    primaryEntity: "Invoice",
    personas: ["Analyst", "Controller", "CFO"],
    toolCount: 3,
    cognitiveCount: 1,
    totalCaps: 4,
    aiFeatures: ["Forecast Generate"],
    commercialTier: "Pro",
    price: "$199/mo",
    readiness: 70,
    description: "Invoices, expenses, forecasting",
  },
  {
    id: "legal",
    label: "Legal",
    shortLabel: "Legal",
    department: "Legal",
    primaryEntity: "Contract",
    personas: ["Counsel", "Contract Mgr", "GC"],
    toolCount: 2,
    cognitiveCount: 2,
    totalCaps: 4,
    aiFeatures: ["Clause Extract", "Risk Flag"],
    commercialTier: "Enterprise",
    price: "$399/mo",
    readiness: 50,
    description: "Contracts, compliance, risk",
  },
  {
    id: "personal",
    label: "Personal",
    shortLabel: "Personal",
    department: "Personal",
    primaryEntity: "Personal Task",
    personas: ["IC", "Founder Personal"],
    toolCount: 2,
    cognitiveCount: 3,
    totalCaps: 5,
    aiFeatures: ["Daily Brief", "Priority Rank", "Memory Search"],
    commercialTier: "Free",
    price: "$0",
    readiness: 90,
    description: "Personal productivity, memory",
  },
  {
    id: "operations",
    label: "Operations",
    shortLabel: "Ops",
    department: "Operations",
    primaryEntity: "Incident",
    personas: ["Ops Eng", "SRE", "Ops Mgr"],
    toolCount: 3,
    cognitiveCount: 1,
    totalCaps: 4,
    aiFeatures: ["System Diagnosis"],
    commercialTier: "Pro",
    price: "$149/mo",
    readiness: 60,
    description: "Incidents, access, runbooks",
  },
];

const COMMON_SHELL = [
  { id: "home", label: "Home", items: ["Daily Briefing"] },
  { id: "my-work", label: "My Work", items: ["Inbox", "Tasks", "Queue", "Approvals", "Notifications"] },
  { id: "communications", label: "Communications", items: ["Activity", "Email", "Calendar", "Meetings", "Chat", "Calls"] },
  { id: "personal", label: "Personal", items: ["Notes", "Knowledge", "Brainstorming"] },
  { id: "platform", label: "Platform", items: ["Integrations", "Automations", "Governance"] },
];

const TIERS = [
  {
    id: "free",
    label: "Free",
    price: "$0",
    priceNote: "per user/mo",
    includes: "Common shell only",
    capabilities: "Tool plane: view, search, basic CRUD",
    ai: "No AI",
    bestFor: "Personal, trial",
    cta: "Start free",
  },
  {
    id: "starter",
    label: "Starter",
    price: "$99",
    priceNote: "per user/mo",
    includes: "1 role workbench",
    capabilities: "Tool plane + 1-2 AI features",
    ai: "Draft, Search, Summarize",
    bestFor: "Support, HR, single team",
    cta: "Start Starter",
    popular: false,
  },
  {
    id: "pro",
    label: "Pro",
    price: "$199",
    priceNote: "per user/mo",
    includes: "3 role workbenches",
    capabilities: "Tool + Cognitive (3-4 AI features)",
    ai: "Forecast, Analyze, Generate, Personalize",
    bestFor: "Sales, Marketing, CS, Tech",
    cta: "Start Pro",
    popular: true,
  },
  {
    id: "enterprise",
    label: "Enterprise",
    price: "$499",
    priceNote: "per user/mo",
    includes: "All 13 workbenches",
    capabilities: "Full cognitive plane + custom Twins",
    ai: "All AI + custom models + autonomy",
    bestFor: "Founder, BizOps, Legal, full suite",
    cta: "Contact sales",
    popular: false,
  },
];

export function CapabilityArchitecture() {
  const [selectedRole, setSelectedRole] = useState<string | null>("sales");
  const [viewMode, setViewMode] = useState<"grid" | "tiers">("grid");

  const selected = ROLES.find((r) => r.id === selectedRole);

  return (
    <div className="min-h-screen bg-background text-foreground">
      <EstateNoteHeader
        title="Capability Architecture"
        description="Planning notes for one shell and 13 role projections. Recorded scores are not a current measurement."
        links={[
          { href: "/monitor/estate", label: "Estate" },
          { href: "/monitor/estate/commercial", label: "Playbook" },
          { href: platformHref("/"), label: "Platform Console" },
        ]}
      />

      {/* Hero */}
      <div className="px-4 py-4 lg:px-6">
        <div className="max-w-[760px]">
          <div className="inline-flex items-center gap-2 rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-foreground">
            <span className="h-1.5 w-1.5 rounded-full bg-primary" />
            You&apos;re right — the shell is common. AI is the product.
          </div>
          <p className="mt-4 font-display text-balance text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
            One workbench shell.
            <br />
            <span className="text-muted-foreground">13 role projections. AI is the SKU.</span>
          </p>
          <p className="mt-4 max-w-[640px] text-sm leading-6 text-muted-foreground">
            Every role sees the same Home, My Work, Communications, and Platform. What changes is the <span className="font-semibold text-foreground">Work</span> section — 16 views per role, powered by different AI capabilities. Tool plane is table stakes. Cognitive plane is what you charge for.
          </p>
          <div className="mt-6 flex flex-wrap gap-2">
            <Button type="button" size="sm" variant={viewMode === "grid" ? "default" : "ghost"} aria-pressed={viewMode === "grid"} onClick={() => setViewMode("grid")}>
              13 Workbenches
            </Button>
            <Button type="button" size="sm" variant={viewMode === "tiers" ? "default" : "ghost"} aria-pressed={viewMode === "tiers"} onClick={() => setViewMode("tiers")}>
              Commercial Tiers
            </Button>
            <span className="inline-flex items-center rounded-full border border-border bg-card px-3 py-2 text-[11px] text-muted-foreground">Standalone deployments · shared shell</span>
          </div>
        </div>

        {/* Common shell visualization */}
        <div className="mt-8 rounded-lg border border-border bg-card p-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className={recordTitleClass}>Common shell — every user gets this</div>
            <span className="rounded-full bg-foreground px-2.5 py-1 text-[11px] font-semibold text-background">Shared across all 13 · no extra cost</span>
          </div>
          <div className="mt-4 grid grid-cols-12 gap-3">
            {COMMON_SHELL.map((group) => (
              <div key={group.id} className="col-span-12 sm:col-span-6 lg:col-span-2 rounded-lg border border-border bg-muted p-4">
                <div className="text-sm font-semibold leading-6 tracking-tight text-foreground">{group.label}</div>
                <div className="mt-2 flex flex-wrap gap-1">
                  {group.items.map((item) => (
                    <span key={item} className="rounded-full bg-card px-2 py-1 text-[11px] font-medium text-muted-foreground ring-1 ring-border">
                      {item}
                    </span>
                  ))}
                </div>
              </div>
            ))}
            <div className="col-span-12 sm:col-span-6 lg:col-span-2 rounded-lg border border-primary/30 bg-primary/10 p-4">
              <div className="text-sm font-semibold leading-6 tracking-tight text-foreground">Work · role-specific</div>
              <div className="mt-2 text-sm leading-6 text-foreground">16 views per role. This is where AI capabilities differentiate. Tool vs Cognitive.</div>
              <div className="mt-2 inline-flex rounded-full bg-primary px-2 py-1 text-[11px] font-bold uppercase tracking-[0.16em] text-primary-foreground">The product</div>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap gap-2 text-sm leading-6">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-foreground px-3 py-1.5 font-medium text-background">
              <span className="h-1.5 w-1.5 rounded-full bg-card" /> Shell: 1 codebase, 13 projections
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5 font-medium text-foreground">
              Standalone: each role can deploy separately via subdomain
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-3 py-1.5 font-medium text-foreground">
              Commercial: charge by cognitive capabilities, not by shell
            </span>
          </div>
        </div>
      </div>

      {/* 13 workbenches grid */}
      {viewMode === "grid" && (
        <div className="px-4 pb-4 lg:px-6">
          <div className="flex items-baseline justify-between gap-4">
            <h2 className={recordTitleClass}>13 role workbenches — click to see AI capabilities</h2>
            <span className="hidden sm:inline text-sm leading-6 text-muted-foreground">Tool plane = CRUD · Cognitive plane = AI (the SKU)</span>
          </div>

          <div className="mt-4 grid grid-cols-12 gap-3">
            {ROLES.map((role) => (
              <button
                key={role.id}
                onClick={() => setSelectedRole(role.id)}
                className={`col-span-12 sm:col-span-6 lg:col-span-3 text-left rounded-lg border p-4 transition ${
                  selectedRole === role.id ? "border-foreground bg-foreground text-background shadow-sm" : "border-border bg-card hover:border-border hover:shadow-sm"
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-xs font-bold text-primary-foreground">{role.shortLabel.slice(0, 2)}</span>
                    <div>
                      <div className={`text-sm font-semibold leading-6 tracking-tight ${selectedRole === role.id ? "text-background" : "text-foreground"}`}>{role.label}</div>
                      <div className={`text-[11px] ${selectedRole === role.id ? "text-background/75" : "text-muted-foreground"}`}>{role.primaryEntity} · {role.department}</div>
                    </div>
                  </div>
                  <span className={`shrink-0 rounded-full px-2 py-1 text-[11px] font-semibold ${selectedRole === role.id ? "bg-card text-foreground" : "bg-foreground text-background"}`}>{role.price}</span>
                </div>
                <div className={`mt-3 text-sm leading-6 ${selectedRole === role.id ? "text-background/75" : "text-muted-foreground"}`}>{role.description}</div>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {role.aiFeatures.slice(0, 3).map((f) => (
                    <span key={f} className={`rounded-full px-2 py-1 text-[11px] font-medium ${selectedRole === role.id ? "bg-background/15 text-background ring-1 ring-background/30" : "bg-primary/10 text-foreground ring-1 ring-primary/20"}`}>
                      {f}
                    </span>
                  ))}
                  {role.aiFeatures.length > 3 && <span className={`rounded-full px-2 py-1 text-[11px] ${selectedRole === role.id ? "bg-background/15 text-background" : "bg-muted text-muted-foreground"}`}>+{role.aiFeatures.length - 3}</span>}
                </div>
                <div className="mt-3 flex items-center gap-2">
                  <div className="flex items-center gap-1">
                    <span className={`h-1.5 w-1.5 rounded-full ${selectedRole === role.id ? "bg-background" : "bg-border"}`} />
                    <span className={`text-[11px] ${selectedRole === role.id ? "text-background/75" : "text-muted-foreground"}`}>{role.toolCount} tool</span>
                  </div>
                  <span className={`text-[11px] ${selectedRole === role.id ? "text-background/75" : "text-muted-foreground"}`}>·</span>
                  <div className="flex items-center gap-1">
                    <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                    <span className={`text-[11px] font-medium ${selectedRole === role.id ? "text-background" : "text-primary"}`}>{role.cognitiveCount} AI</span>
                  </div>
                  <span className={`ml-auto text-[11px] font-medium ${selectedRole === role.id ? "text-background/75" : "text-muted-foreground"}`}>{role.commercialTier}</span>
                </div>
              </button>
            ))}
          </div>

          {/* Selected role detail */}
          {selected && (
            <div className="mt-6 grid grid-cols-12 gap-4">
              <div className="col-span-12 lg:col-span-8 rounded-lg border border-border bg-card p-4 shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary text-sm leading-6 font-bold text-primary-foreground">{selected.shortLabel.slice(0, 2)}</span>
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">{selected.department} · {selected.primaryEntity}</div>
                      <div className="font-display text-lg font-semibold tracking-tight text-foreground">{selected.label} Workbench</div>
                      <div className="text-sm leading-6 text-muted-foreground">{selected.personas.join(" · ")} · 16 views · {selected.totalCaps} capabilities</div>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <span className="rounded-full bg-foreground px-3 py-1.5 text-[11px] font-semibold text-background">{selected.price} · {selected.commercialTier}</span>
                    <span className={`rounded-full px-3 py-1.5 text-[11px] font-medium ${selected.readiness >= 80 ? "bg-[var(--success-muted)] text-[var(--success-muted-foreground)] ring-1 ring-success/40" : selected.readiness >= 60 ? "bg-[var(--warning-muted)] text-[var(--warning-muted-foreground)] ring-1 ring-warning/40" : "bg-muted text-muted-foreground ring-1 ring-border"}`}>recorded score {selected.readiness}</span>
                  </div>
                </div>

                <div className="mt-6 grid grid-cols-12 gap-4">
                  <div className="col-span-12 md:col-span-6 rounded-lg border border-border bg-muted p-4">
                    <div className={recordTitleClass}>Tool plane — included</div>
                    <div className="mt-1 text-sm leading-6 text-muted-foreground">CRUD, create/update/close, log activity. Table stakes — every tier gets this.</div>
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {Array.from({ length: selected.toolCount }).map((_, i) => (
                        <span key={i} className="rounded-full bg-card px-2.5 py-1 text-[11px] font-medium text-foreground ring-1 ring-border">Tool {i + 1}</span>
                      ))}
                    </div>
                    <div className="mt-3 text-sm leading-6 text-muted-foreground">{selected.toolCount} capabilities · governance: allowed / approval_required</div>
                  </div>
                  <div className="col-span-12 md:col-span-6 rounded-lg border border-primary/30 bg-primary/10 p-4">
                    <div className="text-sm font-semibold leading-6 tracking-tight text-foreground">Cognitive plane — the SKU</div>
                    <div className="mt-1 text-sm leading-6 text-foreground">AI features you charge for. This is the commercial differentiator.</div>
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {selected.aiFeatures.map((f) => (
                        <span key={f} className="rounded-full bg-primary px-2.5 py-1 text-[11px] font-semibold text-primary-foreground">{f}</span>
                      ))}
                    </div>
                    <div className="mt-3 text-sm leading-6 text-foreground">{selected.cognitiveCount} AI capabilities · plane: cognitive · this is what you monetize</div>
                  </div>
                </div>

                <div className="mt-4 rounded-lg border border-border bg-card p-4 shadow-sm">
                  <div className={recordTitleClass}>How to sell this workbench standalone</div>
                  <div className="mt-2 grid grid-cols-12 gap-3">
                    <div className="col-span-12 md:col-span-4 rounded-lg bg-muted p-4">
                      <div className={recordTitleClass}>Deploy</div>
                      <div className="mt-1 text-sm leading-6 text-muted-foreground">{selected.label.toLowerCase()}.spineworkspace.com — same shell, filtered Work nav, tenant-isolated data</div>
                    </div>
                    <div className="col-span-12 md:col-span-4 rounded-lg bg-muted p-4">
                      <div className={recordTitleClass}>Gate</div>
                      <div className="mt-1 text-sm leading-6 text-muted-foreground">Descope auth + entitlement check: does tenant have {selected.id} + cognitive tier?</div>
                    </div>
                    <div className="col-span-12 md:col-span-4 rounded-lg bg-primary/10 p-4 ring-1 ring-primary/30">
                      <div className="text-sm font-semibold leading-6 tracking-tight text-foreground">Charge</div>
                      <div className="mt-1 text-sm leading-6 text-foreground">Tool plane free, cognitive per-feature. {selected.price} unlocks {selected.cognitiveCount} AI features.</div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="col-span-12 lg:col-span-4 space-y-4">
                <div className="rounded-lg border border-border bg-card p-4 shadow-sm">
                  <div className={recordTitleClass}>Commercial packaging</div>
                  <div className="mt-3 space-y-2">
                    <div className="flex items-center justify-between rounded-lg bg-muted p-4">
                      <span className="text-sm leading-6 font-medium text-foreground">Tool only</span>
                      <span className="text-sm font-semibold leading-6 tracking-tight text-foreground">Free</span>
                    </div>
                    <div className="flex items-center justify-between rounded-lg bg-primary p-4">
                      <span className="text-sm font-semibold leading-6 tracking-tight text-primary-foreground">+ {selected.cognitiveCount} AI features</span>
                      <span className="text-sm leading-6 font-bold text-primary-foreground">{selected.price}</span>
                    </div>
                    <div className="text-sm leading-6 text-muted-foreground">Customer pays for cognitive plane. Tool plane is the wedge to get them in.</div>
                  </div>
                </div>

                <div className="rounded-lg border border-warning/40 bg-[var(--warning-muted)] p-4">
                  <div className="text-sm font-semibold leading-6 tracking-tight text-[var(--warning-muted-foreground)]">Founder insight</div>
                  <div className="mt-2 text-sm leading-6 font-medium text-[var(--warning-muted-foreground)]">Don&apos;t sell 13 workbenches. Sell AI capabilities.</div>
                  <div className="mt-2 text-sm leading-6 text-[var(--warning-muted-foreground)]">Shell is free — it&apos;s the same for everyone. What&apos;s scarce is Deal Risk, Churn Predict, Content Generate. Package those as add-ons, not workbenches.</div>
                </div>

                <div className="rounded-lg border border-border bg-foreground p-4 text-background">
                  <div className="text-sm font-semibold leading-6 tracking-tight text-background">Standalone = same shell, filtered Work</div>
                  <div className="mt-2 text-sm leading-6 text-background/80">Deploy {selected.id}.spineworkspace.com with full shell. User sees all common nav, but Work only shows {selected.label} views. Data isolated by tenant. No code fork — just entitlement filter.</div>
                  <div className="mt-3 inline-flex rounded-full bg-card px-3 py-1.5 text-[11px] font-semibold text-foreground">1 codebase → 13 deployments</div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Tiers view */}
      {viewMode === "tiers" && (
        <div className="px-4 pb-4 lg:px-6">
          <div className="rounded-lg border border-border bg-card p-4 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <h2 className={recordTitleClass}>Commercial tiers — charge by AI, not by workbench</h2>
                <p className="mt-2 max-w-[640px] text-sm leading-6 text-muted-foreground">Tool plane is free (gets them in). Cognitive plane is the product. Tiers unlock more AI capabilities, not more workbenches — though Enterprise bundles all 13.</p>
              </div>
              <span className="rounded-full bg-primary px-3 py-1.5 text-[11px] font-semibold text-primary-foreground">AI is the SKU</span>
            </div>

            <div className="mt-6 grid grid-cols-12 gap-4">
              {TIERS.map((tier) => (
                <div key={tier.id} className={`col-span-12 md:col-span-6 lg:col-span-3 rounded-lg border p-4 ${tier.popular ? "border-primary/40 bg-primary/10 shadow-sm" : "border-border bg-muted"}`}>
                  {tier.popular && <div className="inline-flex rounded-full bg-primary px-2.5 py-1 text-[11px] font-bold uppercase tracking-[0.16em] text-primary-foreground">Most popular</div>}
                  <div className={`text-sm font-semibold leading-6 tracking-tight ${tier.popular ? "text-foreground" : "text-foreground"} ${tier.popular ? "mt-2" : ""}`}>{tier.label}</div>
                  <div className="mt-1 flex items-baseline gap-1">
                    <span className={`font-display text-2xl font-semibold tracking-tight ${tier.popular ? "text-foreground" : "text-foreground"}`}>{tier.price}</span>
                    <span className={`text-sm leading-6 ${tier.popular ? "text-foreground" : "text-muted-foreground"}`}>{tier.priceNote}</span>
                  </div>
                  <div className="mt-4 space-y-2.5 text-sm leading-6">
                    <div className="flex gap-2">
                      <span className={tier.popular ? "text-foreground" : "text-muted-foreground"}>Includes</span>
                      <span className={`font-medium ${tier.popular ? "text-foreground" : "text-foreground"}`}>{tier.includes}</span>
                    </div>
                    <div className="flex gap-2">
                      <span className={tier.popular ? "text-foreground" : "text-muted-foreground"}>Capabilities</span>
                      <span className={`font-medium ${tier.popular ? "text-foreground" : "text-foreground"}`}>{tier.capabilities}</span>
                    </div>
                    <div className="flex gap-2">
                      <span className={tier.popular ? "text-foreground" : "text-muted-foreground"}>AI</span>
                      <span className={`font-semibold ${tier.popular ? "text-foreground" : "text-foreground"}`}>{tier.ai}</span>
                    </div>
                    <div className="flex gap-2">
                      <span className={tier.popular ? "text-foreground" : "text-muted-foreground"}>Best for</span>
                      <span className={tier.popular ? "text-foreground" : "text-muted-foreground"}>{tier.bestFor}</span>
                    </div>
                  </div>
                  <p className={`mt-4 text-sm leading-6 ${tier.popular ? "text-foreground" : "text-muted-foreground"}`}>Recorded label: {tier.cta}. Checkout is not on this page.</p>
                  <Button asChild className="mt-3 w-full">
                    <a href={platformHref("/admin/billing")}>Open billing</a>
                  </Button>
                </div>
              ))}
            </div>

            <div className="mt-6 grid grid-cols-12 gap-4">
              <div className="col-span-12 lg:col-span-8 rounded-lg border border-border bg-muted p-4">
                <div className={recordTitleClass}>How it works — one shell, entitlements unlock AI</div>
                <div className="mt-4 flex flex-wrap items-center gap-2 text-sm leading-6">
                  <span className="rounded-full bg-card px-3 py-2 font-medium text-foreground ring-1 ring-border">User logs in → Descope</span>
                  <span className="text-muted-foreground">→</span>
                  <span className="rounded-full bg-card px-3 py-2 font-medium text-foreground ring-1 ring-border">Entitlement: which roles + which AI?</span>
                  <span className="text-muted-foreground">→</span>
                  <span className="rounded-full bg-primary px-3 py-2 font-semibold text-primary-foreground">Shell renders + AI features gated</span>
                </div>
                <div className="mt-4 grid grid-cols-3 gap-3">
                  <div className="rounded-lg bg-card p-4 ring-1 ring-border">
                    <div className={recordTitleClass}>Free user</div>
                    <div className="mt-1 text-sm leading-6 text-muted-foreground">Sees shell + 1 role&apos;s tool plane. No AI. Wedge to upgrade.</div>
                  </div>
                  <div className="rounded-lg bg-card p-4 ring-1 ring-border">
                    <div className={recordTitleClass}>Pro user</div>
                    <div className="mt-1 text-sm leading-6 text-muted-foreground">3 roles + 3-4 AI features per role. $199/mo. Most will land here.</div>
                  </div>
                  <div className="rounded-lg bg-primary p-4 text-primary-foreground">
                    <div className="text-sm font-semibold leading-6 tracking-tight text-primary-foreground">Enterprise</div>
                    <div className="mt-1 text-sm leading-6 text-primary-foreground">All 13 + all AI + custom Twins. $499/mo. Land-and-expand target.</div>
                  </div>
                </div>
              </div>
              <div className="col-span-12 lg:col-span-4 rounded-lg border border-warning/40 bg-[var(--warning-muted)] p-4">
                <div className="text-sm font-semibold leading-6 tracking-tight text-[var(--warning-muted-foreground)]">Why this beats &quot;sell workbenches&quot;</div>
                <div className="mt-2 text-sm leading-6 font-medium text-[var(--warning-muted-foreground)]">Workbenches are not the product. Capabilities are.</div>
                <ul className="mt-3 space-y-1.5 text-sm leading-6 text-[var(--warning-muted-foreground)]">
                  <li>· Selling &quot;Sales Workbench $149&quot; caps you at 13 SKUs</li>
                  <li>· Selling &quot;Deal Risk AI $29 + Forecast $49&quot; is infinite SKUs</li>
                  <li>· Customer buys AI they need, not role they are</li>
                  <li>· Same shell, different entitlements — no code fork</li>
                </ul>
              </div>
            </div>
          </div>

          <div className="mt-6 rounded-lg border border-border bg-card p-4 shadow-sm">
            <h3 className={recordTitleClass}>Standalone deployments — same shell, filtered Work</h3>
            <p className="mt-2 max-w-[720px] text-sm leading-6 text-muted-foreground">Each role can deploy as standalone (sales.spineworkspace.com) without forking code. It&apos;s the same Next.js app — middleware checks hostname → resolves role → filters Work nav → checks entitlements → renders. Data isolated by tenant header. One codebase, 13 deployments, zero duplication.</p>
            <div className="mt-4 grid grid-cols-12 gap-3">
              {[
                { label: "One codebase", desc: "apps/web + packages/workbenches. No fork per role." },
                { label: "13 hostnames", desc: "sales., support., finance. etc. All point to same deployment." },
                { label: "Entitlement filter", desc: "Middleware: hostname → role → Work nav filter → AI gate." },
                { label: "Tenant isolation", desc: "TENANT_HEADER + RLS. Same DB, isolated rows." },
              ].map((item) => (
                <div key={item.label} className="col-span-12 sm:col-span-6 lg:col-span-3 rounded-lg border border-border bg-muted p-4">
                  <div className="text-sm font-semibold leading-6 tracking-tight text-foreground">{item.label}</div>
                  <div className="mt-1 text-sm leading-6 text-muted-foreground">{item.desc}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Footer */}
      <div className="px-4 pb-4 lg:px-6">
        <div className="rounded-lg border border-border bg-foreground p-4 text-background">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="text-sm font-semibold leading-6 tracking-tight text-background">Your insight, built</div>
              <div className="mt-1 font-display text-lg font-semibold tracking-tight">Common shell, AI as the SKU, standalone via entitlements.</div>
              <div className="mt-2 max-w-[640px] text-sm leading-6 text-background/80">You were right — don&apos;t sell workbenches, sell capabilities. Tool plane gets them in, cognitive plane is the product. One codebase, 13 projections, infinite packaging via entitlements.</div>
            </div>
            <div className="flex gap-2">
              <Button asChild variant="outline" size="sm" className="bg-background text-foreground hover:text-accent-foreground dark:bg-background dark:text-foreground">
                <Link href="/monitor/estate">Estate Hub</Link>
              </Button>
              <Button asChild size="sm">
                <Link href="/monitor/estate/commercial">Playbook</Link>
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
