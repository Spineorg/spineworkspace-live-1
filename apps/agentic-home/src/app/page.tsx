import { AppShell, type ShellNavGroup } from "@spineworkspace/app-shell";

import { platformHref, workbenchHref } from "@/lib/app-origins";

const NAV = [
  {
    label: "Home",
    items: [
      { href: "#twin-home", label: "Twin Home" },
      { href: "#today", label: "Today" },
      { href: "#objectives", label: "Objectives" },
      { href: "#active-work", label: "Active Work" },
      { href: "#decisions", label: "Pending Decisions" },
    ],
  },
  {
    label: "Intelligence",
    items: [
      { href: "#agents", label: "Agents" },
      { href: "#models", label: "Models" },
    ],
  },
  {
    label: "Context",
    items: [
      { href: "#context", label: "Business Context" },
      { href: "#knowledge", label: "Knowledge" },
      { href: "#memory", label: "Memory" },
    ],
  },
  {
    label: "Execution",
    items: [
      { href: "#proposals", label: "Proposals" },
      { href: "#plans", label: "Execution Plans" },
      { href: "#readback", label: "Readback" },
    ],
  },
] as const;

const OODA = [
  ["1 · Observe", "No session is bound."],
  ["2 · Orient", "No account scope is bound."],
  ["3 · Decide", "No decisions are waiting."],
  ["4 · Act", "Approval stays required. Nothing runs from this page."],
] as const;

const NAVIGATION: ShellNavGroup[] = NAV.map((group) => ({
  label: group.label,
  items: group.items.map((item) => ({ href: item.href, label: item.label, current: item.href === "#twin-home" })),
}));

/**
 * Twin Home inside the shared application shell (Pure Platform plan step 5). The shell follows the UX Pilot
 * designs WB-SHELL-001 and PLT-HOME-003 with the Spine Workspace tokens; the page body is the Twin Home frame's
 * structure (AI-TWN-001) without its specimen names or counts. No session is wired here yet (founder
 * decision 3 of ADR-2026-12-02-02), so the shell shows the signed-out state and nothing is read. Twin still
 * opens in the Human Workbench until a signed-in session is bound here.
 */
export default function AgenticHomePage() {
  return (
    <AppShell
      application="agentic-home"
      applicationHrefs={{
        "human-workbench": workbenchHref("/workspace"),
        "agentic-home": "/",
        "spine-fabric": null,
        "platform-console": platformHref("/"),
      }}
      context={null}
      navigation={NAVIGATION}
      sidebarTone="ink"
      signInHref={workbenchHref("/login")}
      breadcrumbs={[{ label: "Home" }, { label: "Twin Home" }]}
    >
      <div className="text-[13px]">
        <h1 id="twin-home" className="text-xl font-semibold text-foreground">Twin Home</h1>
        <p className="mt-2 max-w-2xl rounded-md border border-warning/30 bg-warning-muted px-3 py-2 text-warning-muted-foreground">
          Not open yet. No organization, workspace, or Twin session is bound on this application.
        </p>
        <a href={workbenchHref("/workspace/twin")} className="mt-3 inline-flex h-8 items-center justify-center rounded-md bg-primary px-3 text-primary-foreground">
          Open Twin in the Workbench
        </a>
        <section aria-label="OODA" className="mt-4 grid grid-cols-1 gap-2 rounded-lg border border-border bg-card p-3 sm:grid-cols-2 xl:grid-cols-4">
          {OODA.map(([title, body]) => (
            <div key={title} className="rounded-md border border-border bg-muted p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{title}</p>
              <p className="mt-1 font-medium text-foreground">{body}</p>
            </div>
          ))}
        </section>
        <div className="mt-4 grid gap-4 xl:grid-cols-3">
          <section id="proposals" className="rounded-lg border border-border bg-card p-4 xl:col-span-2">
            <h2 className="font-semibold text-foreground">Proposed action</h2>
            <p className="mt-2 text-muted-foreground">No proposal is loaded. A plan is not frozen and nothing is sent for approval.</p>
          </section>
          <section id="objectives" className="rounded-lg border border-border bg-card p-4">
            <h2 className="font-semibold text-foreground">Current objectives</h2>
            <p className="mt-2 text-muted-foreground">No objectives are loaded.</p>
          </section>
          <section id="today" className="rounded-lg border border-border bg-card p-4">
            <h2 className="font-semibold text-foreground">Today</h2>
            <p className="mt-2 text-muted-foreground">No signals are loaded.</p>
          </section>
          <section id="active-work" className="rounded-lg border border-border bg-card p-4">
            <h2 className="font-semibold text-foreground">Active Work</h2>
            <p className="mt-2 text-muted-foreground">No work is in progress on this application.</p>
          </section>
          <section id="decisions" className="rounded-lg border border-border bg-card p-4">
            <h2 className="font-semibold text-foreground">Pending Decisions</h2>
            <p className="mt-2 text-muted-foreground">No decisions are waiting.</p>
          </section>
          <section id="agents" className="rounded-lg border border-border bg-card p-4">
            <h2 className="font-semibold text-foreground">Agents</h2>
            <p className="mt-2 text-muted-foreground">The agent registry is not bound.</p>
          </section>
          <section id="models" className="rounded-lg border border-border bg-card p-4">
            <h2 className="font-semibold text-foreground">Models</h2>
            <p className="mt-2 text-muted-foreground">No model is selected.</p>
          </section>
          <section id="context" className="rounded-lg border border-border bg-card p-4">
            <h2 className="font-semibold text-foreground">Business Context</h2>
            <p className="mt-2 text-muted-foreground">No business context is loaded.</p>
          </section>
          <section id="knowledge" className="rounded-lg border border-border bg-card p-4">
            <h2 className="font-semibold text-foreground">Knowledge</h2>
            <p className="mt-2 text-muted-foreground">No knowledge sources are loaded.</p>
          </section>
          <section id="memory" className="rounded-lg border border-border bg-card p-4">
            <h2 className="font-semibold text-foreground">Memory</h2>
            <p className="mt-2 text-muted-foreground">Organization, personal, and agentic memory are separate. None is loaded.</p>
          </section>
          <section id="plans" className="rounded-lg border border-border bg-card p-4">
            <h2 className="font-semibold text-foreground">Execution Plans</h2>
            <p className="mt-2 text-muted-foreground">No plan is loaded.</p>
          </section>
          <section id="readback" className="rounded-lg border border-border bg-card p-4">
            <h2 className="font-semibold text-foreground">Readback</h2>
            <p className="mt-2 text-muted-foreground">No execution result is loaded.</p>
          </section>
        </div>
      </div>
    </AppShell>
  );
}
