"use client";

import { useState, useMemo } from "react";
import Link from "next/link";
import { Button } from "@spineworkspace/design-system/primitives";

import { platformHref } from "@/lib/app-origins";
import { recordTitleClass } from "@/lib/typography";
import { EstateNoteHeader } from "./estate-note-header";

const TIERS = [
  {
    id: "starter",
    label: "Starter",
    price: "$299",
    period: "/mo",
    flowIncluded: "100k records + 50k events",
    overage: "$0.50 / 1k records",
    connectors: "Unlimited",
    pipelines: "5 active",
    ai: "10k AI calls included",
    bestFor: "Single team, 1-2 workbenches",
    cta: "Start free",
    popular: false,
  },
  {
    id: "growth",
    label: "Growth",
    price: "$999",
    period: "/mo",
    flowIncluded: "500k records + 250k events",
    overage: "$0.40 / 1k records",
    connectors: "Unlimited",
    pipelines: "20 active",
    ai: "50k AI calls included",
    bestFor: "Multi-team, 3-5 workbenches",
    cta: "Start Growth",
    popular: true,
  },
  {
    id: "scale",
    label: "Scale",
    price: "$2,999",
    period: "/mo",
    flowIncluded: "2M records + 1M events",
    overage: "$0.30 / 1k records",
    connectors: "Unlimited",
    pipelines: "Unlimited",
    ai: "200k AI calls included",
    bestFor: "Full org, all 13 workbenches",
    cta: "Start Scale",
    popular: false,
  },
  {
    id: "enterprise",
    label: "Enterprise",
    price: "Custom",
    period: "",
    flowIncluded: "Unlimited flow",
    overage: "Volume discounts",
    connectors: "Unlimited",
    pipelines: "Unlimited",
    ai: "Unlimited + custom models",
    bestFor: "10M+ records, dedicated Spine",
    cta: "Contact sales",
    popular: false,
  },
];

const CONNECTORS = [
  { name: "Salesforce", category: "CRM", icon: "◈" },
  { name: "HubSpot", category: "CRM", icon: "⬢" },
  { name: "Zendesk", category: "Support", icon: "⬣" },
  { name: "Jira", category: "Delivery", icon: "⬔" },
  { name: "NetSuite", category: "Finance", icon: "⬓" },
  { name: "Workday", category: "HR", icon: "⬒" },
  { name: "Slack", category: "Comms", icon: "⬕" },
  { name: "Gmail", category: "Comms", icon: "✉" },
];

export function PricingStrategy() {
  const [records, setRecords] = useState(250000);
  const [events, setEvents] = useState(100000);
  const [aiCalls, setAiCalls] = useState(25000);
  const [actions, setActions] = useState(10000);

  const estimate = useMemo(() => {
    const recordsCost = (records / 1000) * 0.5;
    const eventsCost = (events / 1000) * 0.3;
    const aiCost = (aiCalls / 1000) * 2.0;
    const actionsCost = (actions / 1000) * 1.0;
    const total = recordsCost + eventsCost + aiCost + actionsCost;
    
    let tier = "Pay-as-you-go";
    if (total < 299) tier = "Starter covers it";
    else if (total < 999) tier = "Growth saves 20%";
    else if (total < 2999) tier = "Scale saves 35%";
    else tier = "Enterprise custom";
    
    return { recordsCost, eventsCost, aiCost, actionsCost, total, tier };
  }, [records, events, aiCalls, actions]);

  return (
    <div className="min-h-screen bg-background text-foreground">
      <EstateNoteHeader
        title="Pricing Strategy"
        description="Planning notes for usage-based prices. Checkout is not on this page."
        links={[
          { href: "/monitor/estate", label: "Estate" },
          { href: "/monitor/estate/capabilities", label: "Capabilities" },
          { href: platformHref("/"), label: "Platform Console" },
        ]}
      />

      {/* Hero */}
      <div className="px-4 py-4 lg:px-6">
        <div className="max-w-[760px]">
          <div className="inline-flex items-center gap-2 rounded-full border border-success/30 bg-success/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-[var(--success-muted-foreground)]">
            <span className="h-1.5 w-1.5 rounded-full bg-success-muted-foreground" />
            You&apos;re right — per-connector pricing is wrong
          </div>
          <p className="mt-4 font-display text-balance text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
            Connectors are free.
            <br />
            <span className="text-muted-foreground">You pay for data flowing through pipelines.</span>
          </p>
          <p className="mt-4 max-w-[640px] text-sm leading-6 text-muted-foreground">
            Per-connector pricing punishes exploration. A customer with 10 connectors moving 10k records pays more than one with 2 connectors moving 1M records — backwards. <span className="font-semibold text-foreground">Spine charges for flow</span>: records synced, events processed, AI invoked, actions executed. Connectors are unlimited.
          </p>
          <div className="mt-6 flex flex-wrap gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-foreground px-3 py-1.5 text-[11px] font-semibold text-background">
              <span className="h-1.5 w-1.5 rounded-full bg-success-muted" /> Unlimited connectors
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5 text-[11px] font-medium text-muted-foreground">
              Pay-as-you-go · no seat tax
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5 text-[11px] font-medium text-muted-foreground">
              Pipelines = value, not connectors
            </span>
          </div>
        </div>

        {/* Why per-connector is wrong */}
        <div className="mt-8 grid grid-cols-12 gap-3">
          <div className="col-span-12 lg:col-span-6 rounded-lg border border-destructive/30 bg-destructive/10 p-4">
            <div className="flex items-center gap-2">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-destructive text-[11px] font-bold text-primary-foreground">✕</span>
              <div className="text-sm font-semibold leading-6 tracking-tight text-[var(--danger-muted-foreground)]">Per-connector pricing — why it fails</div>
            </div>
            <div className="mt-4 space-y-3 text-sm leading-6 text-muted-foreground">
              <div className="flex gap-2">
                <span className="text-[var(--danger-muted-foreground)]">→</span>
                <span><span className="font-semibold text-foreground">Punishes exploration:</span> Customer wants to try 5 connectors, sees $500/mo before any value. They don&apos;t connect.</span>
              </div>
              <div className="flex gap-2">
                <span className="text-[var(--danger-muted-foreground)]">→</span>
                <span><span className="font-semibold text-foreground">Ignores value:</span> 10 connectors moving 10k records = $500. 2 connectors moving 1M records = $100. Backwards.</span>
              </div>
              <div className="flex gap-2">
                <span className="text-[var(--danger-muted-foreground)]">→</span>
                <span><span className="font-semibold text-foreground">Kills land-and-expand:</span> Every new connector is a procurement decision. Growth stalls.</span>
              </div>
            </div>
            <div className="mt-4 rounded-lg bg-card p-4 text-sm leading-6">
              <div className="font-mono text-muted-foreground">Competitor: $50/connector × 10 = $500/mo</div>
              <div className="font-mono text-[var(--danger-muted-foreground)]">Customer moves 10k records → $0.05/record (insane)</div>
            </div>
          </div>
          <div className="col-span-12 lg:col-span-6 rounded-lg border border-success/30 bg-success/10 p-4">
            <div className="flex items-center gap-2">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-success-muted text-[11px] font-bold text-success-muted-foreground">✓</span>
              <div className="text-sm font-semibold leading-6 tracking-tight text-[var(--success-muted-foreground)]">Flow-based pricing — why it wins</div>
            </div>
            <div className="mt-4 space-y-3 text-sm leading-6 text-muted-foreground">
              <div className="flex gap-2">
                <span className="text-[var(--success-muted-foreground)]">→</span>
                <span><span className="font-semibold text-foreground">Connectors free:</span> Connect everything on day one. Value starts immediately, no procurement.</span>
              </div>
              <div className="flex gap-2">
                <span className="text-[var(--success-muted-foreground)]">→</span>
                <span><span className="font-semibold text-foreground">Pay for value:</span> 10 connectors moving 10k records = $5. 2 connectors moving 1M records = $500. Correct.</span>
              </div>
              <div className="flex gap-2">
                <span className="text-[var(--success-muted-foreground)]">→</span>
                <span><span className="font-semibold text-foreground">Land-and-expand:</span> New connector = zero cost. More data = more value = more revenue. Aligned.</span>
              </div>
            </div>
            <div className="mt-4 rounded-lg bg-card p-4 text-sm leading-6">
              <div className="font-mono text-muted-foreground">Spine: 10 connectors × $0 + 10k records × $0.0005 = $5/mo</div>
              <div className="font-mono text-[var(--success-muted-foreground)]">Customer moves 10k records → $0.0005/record (fair)</div>
            </div>
          </div>
        </div>

        {/* How it works: connectors → pipelines → flow → billing */}
        <div className="mt-6 rounded-lg border border-border bg-card p-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className={recordTitleClass}>How it works — connectors → pipelines → flow → billing</div>
            <span className="rounded-full bg-foreground px-2.5 py-1 text-[11px] font-semibold text-background">You pay at the end, not the start</span>
          </div>
          <div className="mt-6 grid grid-cols-12 gap-3">
            <div className="col-span-12 sm:col-span-6 lg:col-span-3 rounded-lg border border-border bg-muted p-4">
              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-card text-xs">◈</span>
                <div className="text-sm font-semibold leading-6 tracking-tight text-foreground">1. Connectors</div>
                <span className="ml-auto rounded-full bg-success-muted px-2 py-0.5 text-[11px] font-bold text-success-muted-foreground">FREE</span>
              </div>
              <div className="mt-3 text-sm leading-6 text-muted-foreground">Connect any source — Salesforce, Jira, Zendesk, etc. Unlimited. No charge to connect.</div>
              <div className="mt-3 flex flex-wrap gap-1">
                {CONNECTORS.slice(0, 4).map((c) => (
                  <span key={c.name} className="rounded-full bg-card px-2 py-1 text-[11px] font-medium text-muted-foreground ring-1 ring-border">{c.icon} {c.name}</span>
                ))}
              </div>
              <div className="mt-3 text-sm font-medium leading-6 text-[var(--success-muted-foreground)]">→ $0 to connect</div>
            </div>
            <div className="col-span-12 sm:col-span-6 lg:col-span-3 rounded-lg border border-border bg-muted p-4">
              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary text-xs text-primary-foreground">⇄</span>
                <div className="text-sm font-semibold leading-6 tracking-tight text-foreground">2. Pipelines</div>
                <span className="ml-auto rounded-full border border-border bg-card px-2 py-0.5 text-[11px] font-bold text-foreground">INCLUDED</span>
              </div>
              <div className="mt-3 text-sm leading-6 text-muted-foreground">Define what flows: which entities, which events, which AI. Pipelines are config, not cost.</div>
              <div className="mt-3 space-y-1 text-sm leading-6">
                <div className="flex items-center gap-1.5 text-muted-foreground"><span className="h-1 w-1 rounded-full bg-primary" /> Salesforce → Spine: Accounts, Opportunities</div>
                <div className="flex items-center gap-1.5 text-muted-foreground"><span className="h-1 w-1 rounded-full bg-primary" /> Spine → Jira: Create ticket on churn risk</div>
              </div>
              <div className="mt-3 text-sm font-medium leading-6 text-muted-foreground">→ $0 to configure</div>
            </div>
            <div className="col-span-12 sm:col-span-6 lg:col-span-3 rounded-lg border border-success/30 bg-success/10 p-4">
              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-success-muted text-xs text-success-muted-foreground">≋</span>
                <div className="text-sm font-semibold leading-6 tracking-tight text-foreground">3. Data Flow</div>
                <span className="ml-auto rounded-full bg-success-muted px-2 py-0.5 text-[11px] font-bold text-success-muted-foreground">METERED</span>
              </div>
              <div className="mt-3 text-sm leading-6 text-muted-foreground">This is what you pay for: records synced, events processed, AI invoked, actions executed.</div>
              <div className="mt-3 space-y-1 text-[11px] font-medium">
                <div className="flex justify-between text-muted-foreground"><span>Records synced</span><span className="text-[var(--success-muted-foreground)]">$0.50 / 1k</span></div>
                <div className="flex justify-between text-muted-foreground"><span>Events processed</span><span className="text-[var(--success-muted-foreground)]">$0.30 / 1k</span></div>
                <div className="flex justify-between text-muted-foreground"><span>AI invocations</span><span className="text-[var(--success-muted-foreground)]">$2.00 / 1k</span></div>
              </div>
              <div className="mt-3 text-sm font-medium leading-6 text-[var(--success-muted-foreground)]">→ Pay for flow</div>
            </div>
            <div className="col-span-12 sm:col-span-6 lg:col-span-3 rounded-lg border border-border bg-muted p-4">
              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-foreground text-xs text-background">$</span>
                <div className="text-sm font-semibold leading-6 tracking-tight text-foreground">4. Billing</div>
                <span className="ml-auto rounded-full bg-foreground px-2 py-0.5 text-[11px] font-bold text-background">PAY-AS-YOU-GO</span>
              </div>
              <div className="mt-3 text-sm leading-6 text-muted-foreground">Monthly bill = flow × rate. Tiers give volume discounts. No seat tax, no connector tax.</div>
              <div className="mt-3 rounded-lg bg-card p-4 font-mono text-sm leading-6">
                <div className="font-mono text-muted-foreground">250k records × $0.50/1k = $125</div>
                <div className="font-mono text-muted-foreground">100k events × $0.30/1k = $30</div>
                <div className="font-mono font-semibold text-foreground">Total: $155 + tier base</div>
              </div>
              <div className="mt-3 text-sm font-medium leading-6 text-foreground">→ Aligned with value</div>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap gap-2 text-sm leading-6">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-success-muted px-3 py-1.5 font-semibold text-success-muted-foreground">
              <span className="h-1.5 w-1.5 rounded-full bg-success-muted-foreground" /> Connectors: unlimited, free
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted px-3 py-1.5 font-medium text-muted-foreground">
              Pipelines: config, not cost
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-success/30 bg-success/10 px-3 py-1.5 font-medium text-[var(--success-muted-foreground)]">
              Flow: metered, pay-as-you-go
            </span>
          </div>
        </div>
      </div>

      {/* Pricing tiers */}
      <div className="px-4 pb-4 lg:px-6">
        <div className="flex items-baseline justify-between gap-4">
          <h2 className={recordTitleClass}>Tiers — base + flow, not per-connector</h2>
          <span className="hidden sm:inline text-sm leading-6 text-muted-foreground">All tiers: unlimited connectors · pay for flow</span>
        </div>
        <div className="mt-4 grid grid-cols-12 gap-3">
          {TIERS.map((tier) => (
            <div key={tier.id} className={`col-span-12 sm:col-span-6 lg:col-span-3 rounded-lg border border-border bg-card p-4 shadow-sm text-foreground ${tier.popular ? "border-foreground" : "border-border"}`}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold leading-6 tracking-tight text-foreground">{tier.label}</div>
                  <div className="text-sm leading-6 text-muted-foreground">{tier.bestFor}</div>
                </div>
                {tier.popular ? <span className="rounded-full bg-foreground px-2 py-1 text-[11px] font-bold uppercase tracking-[0.16em] text-background">Most popular</span> : null}
              </div>
              <div className="mt-4 flex items-baseline gap-1">
                <span className="font-display text-3xl font-semibold tracking-tight text-foreground">{tier.price}</span>
                <span className="text-sm leading-6 text-muted-foreground">{tier.period}</span>
              </div>
              <div className="mt-1 text-sm leading-6 text-muted-foreground">{tier.flowIncluded}</div>
              <div className="mt-4 space-y-2 border-t border-border pt-4 text-sm leading-6">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Connectors</span>
                  <span className="font-semibold text-foreground">{tier.connectors}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Pipelines</span>
                  <span className="font-semibold text-foreground">{tier.pipelines}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">AI calls</span>
                  <span className="font-semibold text-foreground">{tier.ai}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Overage</span>
                  <span className="font-semibold text-foreground">{tier.overage}</span>
                </div>
              </div>
              <p className="mt-5 text-sm leading-6 text-muted-foreground">
                Recorded label: {tier.cta}. Checkout is not on this page.
              </p>
              <Button asChild className="mt-3 w-full">
                <a href={platformHref("/admin/billing")}>Open billing</a>
              </Button>
              <div className="mt-3 text-center text-sm leading-6 text-muted-foreground">Unlimited connectors · pay for flow</div>
            </div>
          ))}
        </div>
      </div>

      {/* Interactive calculator */}
      <div className="px-4 pb-4 lg:px-6">
        <div className="rounded-lg border border-border bg-card p-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-sm font-semibold leading-6 tracking-tight text-foreground">Pay-as-you-go calculator — estimate your flow</div>
              <div className="text-sm leading-6 text-muted-foreground">Adjust sliders to see your monthly cost. Connectors always free.</div>
            </div>
            <span className="rounded-full border border-border px-3 py-1 text-[11px] font-semibold text-muted-foreground">Illustrative arithmetic</span>
          </div>
          <div className="mt-6 grid grid-cols-12 gap-6">
            <div className="col-span-12 lg:col-span-7 space-y-5">
              {[
                { label: "Records synced / mo", value: records, setter: setRecords, max: 2000000, step: 10000, unit: "records", price: "$0.50 / 1k" },
                { label: "Events processed / mo", value: events, setter: setEvents, max: 1000000, step: 5000, unit: "events", price: "$0.30 / 1k" },
                { label: "AI invocations / mo", value: aiCalls, setter: setAiCalls, max: 200000, step: 1000, unit: "calls", price: "$2.00 / 1k" },
                { label: "Governed actions / mo", value: actions, setter: setActions, max: 100000, step: 1000, unit: "actions", price: "$1.00 / 1k" },
              ].map((item) => (
                <div key={item.label}>
                  <div className="flex items-center justify-between gap-3">
                    <div className="text-sm leading-6 font-medium text-muted-foreground">{item.label}</div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold leading-6 tracking-tight text-foreground">{item.value.toLocaleString()} {item.unit}</span>
                      <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">{item.price}</span>
                    </div>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={item.max}
                    step={item.step}
                    value={item.value}
                    onChange={(e) => item.setter(Number(e.target.value))}
                    className="mt-2 w-full accent-foreground"
                  />
                  <div className="flex justify-between text-[11px] text-muted-foreground">
                    <span>0</span>
                    <span>{item.max.toLocaleString()}</span>
                  </div>
                </div>
              ))}
            </div>
            <div className="col-span-12 lg:col-span-5">
              <div className="rounded-lg border border-border bg-muted p-4">
                <div className={recordTitleClass}>Your monthly estimate</div>
                <div className="mt-4 space-y-2 text-sm leading-6">
                  <div className="flex justify-between text-muted-foreground">
                    <span>Records: {(records / 1000).toLocaleString()}k × $0.50</span>
                    <span className="font-medium text-foreground">${estimate.recordsCost.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between text-muted-foreground">
                    <span>Events: {(events / 1000).toLocaleString()}k × $0.30</span>
                    <span className="font-medium text-foreground">${estimate.eventsCost.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between text-muted-foreground">
                    <span>AI: {(aiCalls / 1000).toLocaleString()}k × $2.00</span>
                    <span className="font-medium text-foreground">${estimate.aiCost.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between text-muted-foreground">
                    <span>Actions: {(actions / 1000).toLocaleString()}k × $1.00</span>
                    <span className="font-medium text-foreground">${estimate.actionsCost.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between border-t border-border pt-3 text-sm font-semibold leading-6 tracking-tight text-foreground">
                    <span>Flow total</span>
                    <span>${estimate.total.toFixed(2)}/mo</span>
                  </div>
                  <div className="rounded-lg bg-success/10 p-4 text-sm leading-6">
                    <div className="font-semibold text-[var(--success-muted-foreground)]">{estimate.tier}</div>
                    <div className="mt-1 text-sm leading-6 text-muted-foreground">
                      {estimate.total < 299 ? "Your flow fits in Starter — $299/mo covers it with headroom." : estimate.total < 999 ? "Growth tier saves 20% on overage — $999/mo base." : estimate.total < 2999 ? "Scale tier saves 35% — $2,999/mo base." : "Enterprise custom pricing with volume discounts."}
                    </div>
                  </div>
                  <div className="text-sm leading-6 text-muted-foreground">
                    Connectors: <span className="font-semibold text-[var(--success-muted-foreground)]">unlimited, $0</span> · Pipelines: <span className="font-semibold text-foreground">included</span> · You pay only for flow.
                  </div>
                </div>
                <p className="mt-4 text-sm leading-6 text-muted-foreground">Checkout is not on this page. The figures above are arithmetic on the sliders.</p>
                <Button asChild className="mt-3 w-full">
                  <a href={platformHref("/admin/billing")}>Open billing</a>
                </Button>
              </div>
              <div className="mt-3 rounded-lg border border-border bg-muted p-4">
                <div className="text-sm font-semibold leading-6 tracking-tight text-foreground">Why this is fair</div>
                <div className="mt-2 space-y-1.5 text-sm leading-6 text-muted-foreground">
                  <div>• Small team, 3 connectors, 50k records → <span className="font-semibold text-foreground">$25/mo</span> (not $150)</div>
                  <div>• Large org, 20 connectors, 2M records → <span className="font-semibold text-foreground">$1,000/mo</span> (not $1,000 + $1,000 connector tax)</div>
                  <div>• You grow connectors free, pay as data grows — aligned.</div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Bottom: what counts as flow */}
        <div className="mt-6 grid grid-cols-12 gap-3">
          <div className="col-span-12 lg:col-span-8 rounded-lg border border-border bg-card p-4 shadow-sm">
            <div className={recordTitleClass}>What counts as flow — and what doesn&apos;t</div>
            <div className="mt-4 grid grid-cols-12 gap-3">
              <div className="col-span-12 sm:col-span-6 rounded-lg border border-success/30 bg-success/10 p-4">
                <div className="text-sm font-semibold leading-6 tracking-tight text-[var(--success-muted-foreground)]">Counts (you pay)</div>
                <div className="mt-2 space-y-1.5 text-sm leading-6 text-muted-foreground">
                  <div>• Record synced to Spine (contact, deal, ticket, invoice)</div>
                  <div>• Event processed (webhook, state change, signal)</div>
                  <div>• AI invocation (Twin, agent, cognitive capability)</div>
                  <div>• Governed action (write back to source)</div>
                  <div>• Pipeline execution (scheduled sync, workflow run)</div>
                </div>
              </div>
              <div className="col-span-12 sm:col-span-6 rounded-lg border border-border bg-muted p-4">
                <div className={recordTitleClass}>Doesn&apos;t count (free)</div>
                <div className="mt-2 space-y-1.5 text-sm leading-6 text-muted-foreground">
                  <div>• Connecting a source (Salesforce, Jira, etc.)</div>
                  <div>• Configuring a pipeline (mapping, filters)</div>
                  <div>• Viewing data in workbench (reads from Spine)</div>
                  <div>• User seats (add teammates free)</div>
                  <div>• Workbenches (all 13 included, gated by flow tier)</div>
                </div>
              </div>
            </div>
          </div>
          <div className="col-span-12 lg:col-span-4 rounded-lg border border-border bg-card p-4 shadow-sm">
            <div className={recordTitleClass}>Number of connectors matters — but not for billing</div>
            <div className="mt-3 text-sm leading-6 text-muted-foreground">
              More connectors = more <span className="font-semibold text-foreground">potential flow</span>, not more cost. A customer with 20 connectors but 100k records pays less than one with 3 connectors and 1M records. That&apos;s correct — value is in data, not connections.
            </div>
            <div className="mt-4 rounded-lg bg-muted p-4 text-sm leading-6">
              <div className="font-semibold text-foreground">Your insight, built:</div>
              <div className="mt-1 text-sm leading-6 text-muted-foreground">Connectors = doors. Pipelines = pipes. Flow = water. You don&apos;t charge for doors, you charge for water.</div>
            </div>
            <div className="mt-4 flex gap-2">
              <Button asChild variant="outline" size="sm" className="flex-1">
                <Link href="/monitor/estate/capabilities">Capabilities</Link>
              </Button>
              <Button asChild size="sm" className="flex-1">
                <Link href="/monitor/estate/commercial">Playbook</Link>
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
