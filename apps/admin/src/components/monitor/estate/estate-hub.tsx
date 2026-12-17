"use client";

import { useState, useMemo } from "react";
import Link from "next/link";
import { Button, PageHeader } from "@spineworkspace/design-system/primitives";

import { platformHref } from "@/lib/app-origins";
import { recordTitleClass } from "@/lib/typography";

type CatalogItem = {
  id: number;
  name: string;
  url: string;
  category: string;
  hosting: string;
  source: string;
  lastDeploy: string;
  vercelProjectId?: string;
};

const CATALOG: CatalogItem[] = [
  { id: 1, name: "SpineWorkspace", url: "https://spineworkspace.com", category: "Marketing site", hosting: "Cloudflare Workers", source: "Worker: spineworkspace-marketing", lastDeploy: "2026-11-01" },
  { id: 2, name: "Spine InnovTech", url: "https://spineinnovtech.com", category: "Marketing site", hosting: "Cloudflare Workers", source: "Worker: spineinnovtech-marketing", lastDeploy: "2026-10-25" },
  { id: 3, name: "Account Success page", url: "https://account-success.spineworkspace.com", category: "Marketing · Workflow pages", hosting: "Cloudflare Workers", source: "Worker: spineworkspace-marketing", lastDeploy: "2026-11-01" },
  { id: 4, name: "Technical Account Success page", url: "https://technical-account-success.spineworkspace.com", category: "Marketing · Workflow pages", hosting: "Cloudflare Workers", source: "Worker: spineworkspace-marketing", lastDeploy: "2026-11-01" },
  { id: 5, name: "Sales page", url: "https://sales.spineworkspace.com", category: "Marketing · Workflow pages", hosting: "Cloudflare Workers", source: "Worker: spineworkspace-marketing", lastDeploy: "2026-11-01" },
  { id: 6, name: "Marketing page", url: "https://marketing.spineworkspace.com", category: "Marketing · Workflow pages", hosting: "Cloudflare Workers", source: "Worker: spineworkspace-marketing", lastDeploy: "2026-11-01" },
  { id: 7, name: "RevOps page", url: "https://revops.spineworkspace.com", category: "Marketing · Workflow pages", hosting: "Cloudflare Workers", source: "Worker: spineworkspace-marketing", lastDeploy: "2026-11-01" },
  { id: 8, name: "Finance page", url: "https://finance.spineworkspace.com", category: "Marketing · Workflow pages", hosting: "Cloudflare Workers", source: "Worker: spineworkspace-marketing", lastDeploy: "2026-11-01" },
  { id: 9, name: "Business Operations page", url: "https://businessops.spineworkspace.com", category: "Marketing · Workflow pages", hosting: "Cloudflare Workers", source: "Worker: spineworkspace-marketing", lastDeploy: "2026-11-01" },
  { id: 10, name: "Content Operations page", url: "https://content.spineworkspace.com", category: "Marketing · Workflow pages", hosting: "Cloudflare Workers", source: "Worker: spineworkspace-marketing", lastDeploy: "2026-11-01" },
  { id: 11, name: "Services Delivery page", url: "https://service.spineworkspace.com", category: "Marketing · Workflow pages", hosting: "Cloudflare Workers", source: "Worker: spineworkspace-marketing", lastDeploy: "2026-11-01" },
  { id: 12, name: "Product & Engineering page", url: "https://productengineering.spineworkspace.com", category: "Marketing · Workflow pages", hosting: "Cloudflare Workers", source: "Worker: spineworkspace-marketing", lastDeploy: "2026-11-01" },
  { id: 13, name: "Human Resources page", url: "https://humanresources.spineworkspace.com", category: "Marketing · Workflow pages", hosting: "Cloudflare Workers", source: "Worker: spineworkspace-marketing", lastDeploy: "2026-11-01" },
  { id: 14, name: "Legal & Compliance page", url: "https://legal.spineworkspace.com", category: "Marketing · Workflow pages", hosting: "Cloudflare Workers", source: "Worker: spineworkspace-marketing", lastDeploy: "2026-11-01" },
  { id: 15, name: "Customer Support page", url: "https://support.spineworkspace.com", category: "Marketing · Workflow pages", hosting: "Cloudflare Workers", source: "Worker: spineworkspace-marketing", lastDeploy: "2026-11-01" },
  { id: 16, name: "Founder & Operations page", url: "https://founderops.spineworkspace.com", category: "Marketing · Workflow pages", hosting: "Cloudflare Workers", source: "Worker: spineworkspace-marketing", lastDeploy: "2026-11-01" },
  { id: 17, name: "Ops page", url: "https://ops.spineworkspace.com", category: "Marketing · Workflow pages", hosting: "Cloudflare Workers", source: "Worker: spineworkspace-marketing", lastDeploy: "2026-11-01" },
  { id: 18, name: "Personal page", url: "https://personal.spineworkspace.com", category: "Marketing · Workflow pages", hosting: "Cloudflare Workers", source: "Worker: spineworkspace-marketing", lastDeploy: "2026-11-01" },
  { id: 19, name: "SpineWorkspace App", url: "https://app.spineworkspace.com", category: "Product app", hosting: "Cloudflare Workers", source: "Worker: spineworkspace-web", lastDeploy: "2026-11-03" },
  { id: 20, name: "Unified SpineWorkspace V1 — Dev", url: "https://dev.spineworkspace.com/", category: "Unified & Testing", hosting: "Vercel", source: "Project: spineworkspace-live", lastDeploy: "2026-11-03 11:13 UTC · recorded note", vercelProjectId: "prj_aphJ2tBFllAtmWD2TRH4wNbW3ozz" },
  { id: 21, name: "Organization Memory", url: "https://org-memory.spineworkspace.com", category: "AI & Continuity", hosting: "Vercel", source: "Project: project-memory-summary", lastDeploy: "2026-11-03 15:14 UTC · recorded note", vercelProjectId: "prj_HfEPAFEDqqhgItSCQm5aNpU4cUyY" },
  { id: 22, name: "SpineWorkOS", url: "https://spineworkos.vercel.app", category: "Unified & Testing", hosting: "Vercel", source: "Project: integratewise-os", lastDeploy: "2026-11-02 20:26 UTC · recorded note", vercelProjectId: "prj_eLy3QxHQw1Uq9oEdY2tk7PQCFeNn" },
  { id: 23, name: "SpineOS", url: "https://spineos.spineworkspace.com", category: "Unified & Testing", hosting: "Vercel", source: "Project: integratewise-os", lastDeploy: "2026-11-02 20:26 UTC · recorded note", vercelProjectId: "prj_eLy3QxHQw1Uq9oEdY2tk7PQCFeNn" },
  { id: 24, name: "Customer Zero", url: "https://zerocustomer.spineworkspace.com/", category: "Unified & Testing", hosting: "Vercel", source: "Project: customer-zero", lastDeploy: "2026-11-02 20:24 UTC · recorded note", vercelProjectId: "prj_x39lyg35cG6NLCd2zxQK6TUu6scm" },
  { id: 25, name: "IntegrateWise Branding", url: "https://integratewise-branding-blush.vercel.app/", category: "Branding", hosting: "Vercel", source: "Project: integratewise-branding", lastDeploy: "2026-11-02 21:50 UTC · recorded note", vercelProjectId: "prj_LLOEiaK62hYGLVvTCQHZpEGdRvvE" },
  { id: 26, name: "Customer Success Workbench", url: "https://cs.spineworkspace.com", category: "Human Workbench", hosting: "Lovable", source: "Lovable-hosted (DNS verified)", lastDeploy: "Not available (no Lovable connector)" },
  { id: 27, name: "Business Cockpit", url: "https://business-cockpit.spineworkspace.com", category: "Human Workbench", hosting: "Lovable", source: "Lovable-hosted (DNS verified)", lastDeploy: "Not available (no Lovable connector)" },
  { id: 28, name: "TwinSpace", url: "https://twinspace.spineworkspace.com/", category: "AI & Continuity", hosting: "Lovable", source: "Lovable-hosted (DNS recorded)", lastDeploy: "Not available (no Lovable connector)" },
  { id: 29, name: "IntegrateWise Sales", url: "https://integratewise-brand.web.app/sales", category: "Human Workbench", hosting: "Firebase", source: "Firebase Hosting", lastDeploy: "Not available (not connected)" },
  { id: 30, name: "IntegrateWise Ops", url: "https://ops.integratewise.ai/", category: "Human Workbench", hosting: "External (Cloudflare-protected)", source: "Separate Cloudflare account", lastDeploy: "Not available" },
];

const CATEGORIES = [
  { id: "all", label: "All 30", count: 30 },
  { id: "Marketing site", label: "Marketing", count: 2 },
  { id: "Marketing · Workflow pages", label: "Workflow Pages", count: 16 },
  { id: "Product app", label: "Product App", count: 1 },
  { id: "Unified & Testing", label: "Unified & Testing", count: 4 },
  { id: "AI & Continuity", label: "AI & Continuity", count: 2 },
  { id: "Human Workbench", label: "Human Workbenches", count: 4 },
  { id: "Branding", label: "Branding", count: 1 },
];

const HOSTING_COLOR: Record<string, string> = {
  "Cloudflare Workers": "border-primary/30 bg-primary/10 text-foreground",
  Vercel: "border-foreground bg-foreground text-background",
  Lovable: "border-destructive/30 bg-danger-muted text-danger-muted-foreground",
  Firebase: "border-warning/40 bg-warning-muted text-warning-muted-foreground",
  "External (Cloudflare-protected)": "border-border bg-muted text-muted-foreground",
};

function HostingBadge({ hosting }: { hosting: string }) {
  return (
    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold tracking-wide uppercase ${HOSTING_COLOR[hosting] || "bg-muted text-muted-foreground border-border"}`}>
      {hosting}
    </span>
  );
}

export function EstateHub() {
  const [activeCategory, setActiveCategory] = useState("all");
  const [search, setSearch] = useState("");
  const [hostFilter, setHostFilter] = useState("all");

  const filtered = useMemo(() => {
    return CATALOG.filter((item) => {
      if (activeCategory !== "all" && item.category !== activeCategory) return false;
      if (hostFilter !== "all" && item.hosting !== hostFilter) return false;
      if (search) {
        const q = search.toLowerCase();
        return item.name.toLowerCase().includes(q) || item.url.toLowerCase().includes(q) || item.category.toLowerCase().includes(q);
      }
      return true;
    });
  }, [activeCategory, hostFilter, search]);

  const grouped = useMemo(() => {
    const groups: Record<string, CatalogItem[]> = {};
    for (const item of filtered) {
      if (!groups[item.category]) groups[item.category] = [];
      groups[item.category].push(item);
    }
    return groups;
  }, [filtered]);

  return (
    <div className="min-h-screen bg-background">
      <PageHeader
        title="Estate Hub"
        description="Planning notes · not a live read. Recorded catalog of 30 SpineWorkspace surfaces. This page does not measure traffic, deploys, or incidents."
        actions={
          <>
            <Button asChild variant="outline" size="sm">
              <Link href="/monitor/estate/commercial">Commercial Playbook</Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <a href={platformHref("/")}>Platform Console</a>
            </Button>
          </>
        }
      />

      <div className="px-4 py-4 lg:px-6">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            <div className="rounded-lg border border-border bg-card p-4 shadow-sm">
              <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Total surfaces</div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="font-mono text-lg font-semibold tabular-nums text-foreground">30</span>
                <span className="text-sm leading-6 text-muted-foreground">listed</span>
              </div>
            </div>
            <div className="rounded-lg border border-border bg-card p-4 shadow-sm">
              <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Production</div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="font-mono text-lg font-semibold tabular-nums text-foreground">19</span>
                <span className="text-sm leading-6 text-muted-foreground">listed on Cloudflare Workers</span>
              </div>
            </div>
            <div className="rounded-lg border border-border bg-card p-4 shadow-sm">
              <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Visitors 24h</div>
              <div className="mt-1 text-sm leading-6 font-medium text-foreground">Not read</div>
            </div>
            <div className="rounded-lg border border-border bg-card p-4 shadow-sm">
              <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Requests 24h</div>
              <div className="mt-1 text-sm leading-6 font-medium text-foreground">Not read</div>
            </div>
            <div className="rounded-lg border border-border bg-card p-4 shadow-sm">
              <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Open issues</div>
              <div className="mt-1 text-sm leading-6 font-medium text-foreground">Not read</div>
            </div>
          </div>

      <div className="py-4">
        <div className="grid grid-cols-12 gap-6">
          {/* Left: Strategy */}
          <div className="col-span-12 lg:col-span-3">
            <div className="sticky top-4 space-y-4">
              <div className="rounded-lg border border-border bg-card shadow-sm p-4">
                <h2 className={recordTitleClass}>How to use them</h2>
                <p className="mt-2 text-sm leading-6 text-muted-foreground">
                  You don&apos;t need to rebuild. You need a <span className="font-semibold text-foreground">routing layer</span> that makes the 30 surfaces feel like one product.
                </p>

                <div className="mt-4 space-y-3">
                  <div className="rounded-lg bg-foreground p-4 text-background">
                    <div className="text-sm font-semibold leading-6 tracking-tight text-background">Tier 1 — Production</div>
                    <div className="mt-1 text-sm leading-6 font-medium">Cloudflare Workers</div>
                    <div className="mt-1 text-sm leading-6 text-background/80">Recorded marketing and app hosts. This page does not measure whether they are serving traffic.</div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      <span className="rounded-full bg-background/15 px-2 py-0.5 text-[11px] font-medium">spineworkspace.com</span>
                      <span className="rounded-full bg-background/15 px-2 py-0.5 text-[11px] font-medium">app.spineworkspace.com</span>
                    </div>
                  </div>

                  <div className="rounded-lg border border-border bg-background p-4">
                    <div className={recordTitleClass}>Tier 2 — Unified Dev</div>
                    <div className="mt-1 text-sm leading-6 font-medium text-foreground">Vercel · spineworkspace-live</div>
                    <div className="mt-1 text-sm leading-6 text-muted-foreground">This repo. The <span className="font-semibold">only</span> place to build new workbench UI. All 18 domain workbenches live here as code (packages/workbenches).</div>
                    <div className="mt-2 text-sm font-medium leading-6 text-foreground">→ Build here. Ship to Cloudflare.</div>
                  </div>

                  <div className="rounded-lg border border-warning/40 bg-warning-muted p-4 text-warning-muted-foreground">
                    <div className="text-sm font-semibold leading-6 tracking-tight">Tier 3 — Harvest</div>
                    <div className="mt-1 text-sm leading-6 font-medium">Lovable / Firebase</div>
                    <div className="mt-1 text-sm leading-6">4 human workbenches with real UX to steal. Don&apos;t maintain — <span className="font-semibold">extract patterns</span> and rebuild in Tier 2.</div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      <span className="rounded-full bg-card px-2 py-0.5 text-[11px] font-medium border">cs.spineworkspace.com</span>
                      <span className="rounded-full bg-card px-2 py-0.5 text-[11px] font-medium border">TwinSpace</span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="rounded-lg border border-border bg-card shadow-sm p-4">
                <h3 className={recordTitleClass}>3-step playbook</h3>
                <ol className="mt-3 space-y-3">
                  <li className="flex gap-3">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-foreground text-[11px] font-bold text-background">1</span>
                    <div>
                      <div className="text-sm font-semibold leading-6 tracking-tight text-foreground">Link, don&apos;t rebuild</div>
                      <div className="text-sm leading-6 text-muted-foreground">Add every surface to this Estate Hub. Users discover workbenches here, then deep-link out. Zero migration.</div>
                    </div>
                  </li>
                  <li className="flex gap-3">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-foreground text-[11px] font-bold text-background">2</span>
                    <div>
                      <div className="text-sm font-semibold leading-6 tracking-tight text-foreground">Harvest Lovable UX</div>
                      <div className="text-sm leading-6 text-muted-foreground">Open cs / business-cockpit / TwinSpace side-by-side. Copy the best views into <code className="rounded bg-muted px-1 py-0.5 text-[11px]">packages/workbenches</code> as real projections.</div>
                    </div>
                  </li>
                  <li className="flex gap-3">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-foreground text-[11px] font-bold text-background">3</span>
                    <div>
                      <div className="text-sm font-semibold leading-6 tracking-tight text-foreground">Consolidate hosting</div>
                      <div className="text-sm leading-6 text-muted-foreground">When a workbench is rebuilt in Tier 2, flip its DNS from Lovable → Cloudflare. One hosting plane.</div>
                    </div>
                  </li>
                </ol>
              </div>

              <div className="rounded-lg bg-foreground p-4 text-background">
                <h3 className="text-sm font-semibold leading-6 tracking-tight text-background">Where code lives</h3>
                <div className="mt-3 space-y-2 font-mono text-sm leading-6">
                  <div className="flex justify-between"><span className="text-background/70">18 workbenches</span><span>packages/workbenches/src/*</span></div>
                  <div className="flex justify-between"><span className="text-background/70">Nav config</span><span>workbench-config</span></div>
                  <div className="flex justify-between"><span className="text-background/70">App shell</span><span>apps/web/app/workspace</span></div>
                  <div className="flex justify-between"><span className="text-background/70">Marketing</span><span>apps/marketing</span></div>
                  <div className="flex justify-between"><span className="text-background/70">Backend</span><span>services/* (Workers)</span></div>
                </div>
                <div className="mt-4 rounded-lg bg-background/15 p-4">
                  <div className="text-sm font-medium leading-6">This page is a static list.</div>
                  <div className="mt-1 text-sm leading-6 text-background/80">It does not read deploy, analytics, or incident APIs. Verified controls stay on the Control Board.</div>
                </div>
              </div>
            </div>
          </div>

          {/* Right: Catalog */}
          <div className="col-span-12 lg:col-span-9">
            {/* Filters */}
            <div className="rounded-lg border border-border bg-card shadow-sm p-4">
              <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                <div className="flex flex-wrap gap-1.5">
                  {CATEGORIES.map((cat) => (
                    <button
                      key={cat.id}
                      onClick={() => setActiveCategory(cat.id)}
                      className={`rounded-full px-3 py-1.5 text-sm leading-6 font-medium transition ${
                        activeCategory === cat.id ? "bg-foreground text-background" : "bg-muted text-muted-foreground hover:bg-accent"
                      }`}
                    >
                      {cat.label} <span className={`ml-1 rounded-full px-1.5 py-0.5 text-[11px] ${activeCategory === cat.id ? "bg-background/20 text-background" : "bg-card text-muted-foreground"}`}>{cat.count}</span>
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  <select value={hostFilter} onChange={(e) => setHostFilter(e.target.value)} className="h-9 rounded-md border border-border bg-transparent px-3 text-sm text-foreground shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50">
                    <option value="all">All hosting</option>
                    <option value="Cloudflare Workers">Cloudflare Workers</option>
                    <option value="Vercel">Vercel</option>
                    <option value="Lovable">Lovable</option>
                    <option value="Firebase">Firebase</option>
                  </select>
                  <div className="relative">
                    <input
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Search workbenches…"
                      className="h-9 w-48 rounded-md border border-border bg-transparent px-3 pl-8 text-sm text-foreground shadow-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
                    />
                    <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="8" /><path d="m21 21-4.3-4.3" /></svg>
                    </span>
                  </div>
                </div>
              </div>
              <div className="mt-3 flex items-center justify-between text-sm leading-6 text-muted-foreground">
                <span>Showing {filtered.length} of 30 surfaces</span>
                <span className="hidden sm:inline">Opens the recorded address. Availability is not checked.</span>
              </div>
            </div>

            {/* Grouped catalog */}
            <div className="mt-4 space-y-6">
              {Object.entries(grouped).map(([category, items]) => (
                <div key={category}>
                  <div className="mb-3 flex items-center gap-2">
                    <h2 className={recordTitleClass}>{category}</h2>
                    <span className="rounded-full bg-foreground px-2 py-0.5 text-[11px] font-bold text-background">{items.length}</span>
                    <div className="h-px flex-1 bg-muted" />
                  </div>
                  <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                    {items.map((item) => (
                      <a
                        key={item.id}
                        href={item.url}
                        target="_blank"
                        rel="noreferrer"
                        className="group relative flex flex-col rounded-lg border border-border bg-card p-4 shadow-sm transition hover:border-primary/30"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="text-sm font-semibold leading-6 tracking-tight text-foreground group-hover:text-foreground">{item.name}</h3>
                          <span className="shrink-0 text-muted-foreground group-hover:text-foreground">
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M7 17 17 7" /><path d="M7 7h10v10" /></svg>
                          </span>
                        </div>
                        <div className="mt-1 truncate text-sm leading-6 text-muted-foreground">{item.url.replace("https://", "")}</div>
                        <div className="mt-3 flex flex-wrap gap-1.5">
                          <HostingBadge hosting={item.hosting} />
                        </div>
                        <div className="mt-3 space-y-1 border-t border-border pt-3">
                          <div className="flex items-center justify-between text-sm leading-6">
                            <span className="font-medium text-muted-foreground">Source</span>
                            <span className="truncate pl-2 font-mono text-foreground">{item.source}</span>
                          </div>
                          <div className="flex items-center justify-between text-sm leading-6">
                            <span className="font-medium text-muted-foreground">Note</span>
                            <span className="text-foreground">{item.lastDeploy}</span>
                          </div>
                        </div>
                        {item.id === 19 && (
                          <div className="mt-3 rounded-lg bg-muted p-4 text-sm font-medium leading-6 text-foreground ring-1 ring-border">Recorded product app address. Traffic is not measured here.</div>
                        )}
                        {item.id === 20 && (
                          <div className="mt-3 rounded-lg bg-foreground p-4 text-sm font-medium leading-6 text-background">★ You are here — build new workbenches in this project</div>
                        )}
                        {item.id === 26 && (
                          <div className="mt-3 rounded-lg bg-warning-muted p-4 text-sm leading-6 text-warning-muted-foreground ring-1 ring-warning/40">
                            Harvest candidate — real CS UX to port into <code className="rounded bg-card px-1">packages/workbenches/cs</code>
                          </div>
                        )}
                      </a>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            {/* Issues */}
            <div className="mt-6 rounded-lg border border-warning/40 bg-warning-muted p-4 text-warning-muted-foreground">
              <h3 className="text-sm font-semibold leading-6 tracking-tight">Notes recorded on 2026-11-03</h3>
              <p className="mt-2 text-sm leading-6">These notes are not rechecked. They are not the current incident list.</p>
              <div className="mt-3 grid gap-2 md:grid-cols-2">
                <div className="rounded-lg bg-card p-4 ring-1 ring-warning/40">
                  <div className="flex items-center gap-2"><span className="text-sm font-semibold leading-6 tracking-tight text-foreground">Continuity build failed</span><span className="ml-auto rounded-full bg-muted px-2 py-0.5 text-[11px] font-bold text-foreground">recorded</span></div>
                  <div className="mt-1 text-sm leading-6 text-muted-foreground">A 2026-11-02 note recorded a failed build for continuity.spineworkspace.com. This page does not recheck it.</div>
                </div>
                <div className="rounded-lg bg-card p-4 ring-1 ring-warning/40">
                  <div className="flex items-center gap-2"><span className="text-sm font-semibold leading-6 tracking-tight text-foreground">AI Native Integration — no build</span><span className="ml-auto rounded-full bg-muted px-2 py-0.5 text-[11px] font-bold text-foreground">recorded</span></div>
                  <div className="mt-1 text-sm leading-6 text-muted-foreground">A 2026-11-03 note recorded failed builds. This page does not recheck them, and the address is not in the catalog.</div>
                </div>
                <div className="rounded-lg bg-card p-4 ring-1 ring-warning/40">
                  <div className="flex items-center gap-2"><span className="text-sm font-semibold leading-6 tracking-tight text-foreground">AI Workspace — DNS missing</span><span className="ml-auto rounded-full bg-muted px-2 py-0.5 text-[11px] font-bold text-foreground">recorded</span></div>
                  <div className="mt-1 text-sm leading-6 text-muted-foreground">A 2026-11-03 note said Cloudflare DNS was missing for ai-workspace.spineworkspace.com. This page does not recheck it.</div>
                </div>
                <div className="rounded-lg bg-card p-4 ring-1 ring-warning/40">
                  <div className="flex items-center gap-2"><span className="text-sm font-semibold leading-6 tracking-tight text-foreground">TwinSpace — recorded 403 note</span><span className="ml-auto rounded-full bg-muted px-2 py-0.5 text-[11px] font-bold text-foreground">recorded</span></div>
                  <div className="mt-1 text-sm leading-6 text-muted-foreground">A 2026-11-03 note recorded 403 responses at the edge. This page does not recheck them.</div>
                </div>
              </div>
            </div>

            {/* Bottom CTA */}
            <div className="mt-6 grid gap-4 md:grid-cols-3">
              <div className="rounded-lg border border-border bg-card shadow-sm p-4">
                <h4 className="text-sm font-semibold leading-6 tracking-tight text-foreground">For users</h4>
                <p className="mt-1 text-sm leading-6 text-muted-foreground">Bookmark this Estate Hub. It&apos;s your launcher — every workbench, one search. No more guessing URLs.</p>
                <div className="mt-3 text-sm leading-6 font-medium text-foreground">→ Share: /monitor/estate</div>
              </div>
              <div className="rounded-lg border border-border bg-card shadow-sm p-4">
                <h4 className="text-sm font-semibold leading-6 tracking-tight text-foreground">For builders</h4>
                <p className="mt-1 text-sm leading-6 text-muted-foreground">Don&apos;t create a new Vercel project. Add a workbench in <code className="rounded bg-muted px-1 py-0.5">packages/workbenches</code> and it appears in the unified app.</p>
                <div className="mt-3 text-sm leading-6 font-medium text-foreground">→ See packages/workbenches/src/*</div>
              </div>
              <div className="rounded-lg bg-foreground p-4 text-background">
                <h4 className="text-sm font-semibold leading-6 tracking-tight">Next step</h4>
                <p className="mt-1 text-sm leading-6 text-background/80">Verified tenant, release, and incident controls are in the operator Admin console.</p>
              </div>
            </div>

            <div className="mt-6 text-center text-sm leading-6 text-muted-foreground">Static planning notes dated 2026-11-03. This page does not call Vercel, Cloudflare, or HTTPS checks.</div>
          </div>
        </div>
      </div>
      </div>
    </div>
  );
}
