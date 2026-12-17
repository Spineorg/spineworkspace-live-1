"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@spineworkspace/design-system/primitives";

import { recordTitleClass } from "@/lib/typography";
import { EstateNoteHeader } from "./estate-note-header";
import { platformHref } from "@/lib/app-origins";

const INTELLIGENCE_PROVIDERS = [
  { name: "OpenAI", model: "Frontier models", icon: "◐", color: "bg-foreground", rented: true },
  { name: "Anthropic", model: "Frontier models", icon: "◑", color: "bg-primary", rented: true },
  { name: "Google", model: "Frontier models", icon: "◒", color: "bg-primary", rented: true },
  { name: "Mistral", model: "Open-weight models", icon: "◓", color: "bg-primary", rented: true },
  { name: "Your LLM", model: "Self-hosted", icon: "⬢", color: "bg-primary", rented: true },
];

const MEMORY_LAYERS = [
  { label: "Business Context", desc: "Entities, relationships, KPIs — your single source of truth", icon: "⬣", owned: true },
  { label: "Continuity", desc: "Every decision, every action, every outcome — preserved", icon: "◈", owned: true },
  { label: "Work & Evidence", desc: "Tasks, approvals, verification — accountable history", icon: "⬔", owned: true },
  { label: "Twin Memory", desc: "Your AI's learned context — portable, not locked to a model", icon: "⬕", owned: true },
];

const COMPARISON = [
  { aspect: "Who pays?", rented: "You pay OpenAI/Anthropic directly", owned: "You pay Spine for storage & flow" },
  { aspect: "Who owns?", rented: "They own the model, you rent inference", owned: "You own the memory, forever" },
  { aspect: "Switch cost?", rented: "Zero — swap one vendor's model for another tomorrow", owned: "Zero — memory moves with you" },
  { aspect: "Lock-in?", rented: "None — BYO intelligence", owned: "None — export anytime, open format" },
  { aspect: "Pricing?", rented: "Their token pricing, pass-through", owned: "Our flow pricing, predictable" },
];

export function IntelligenceMemory() {
  const [selectedProvider, setSelectedProvider] = useState(0);
  const [showMemory, setShowMemory] = useState(true);

  return (
    <div className="min-h-screen bg-background text-foreground">
      <EstateNoteHeader
        title="Intelligence and memory"
        description="Planning notes. This page does not measure model usage or memory size."
        links={[
          { href: "/monitor/estate", label: "Estate" },
          { href: "/monitor/estate/pricing", label: "Pricing" },
          { href: platformHref("/"), label: "Platform Console" },
        ]}
      />

      {/* Hero — the principle */}
      <div className="px-4 py-4 lg:px-6">
        <div className="max-w-[760px]">
          <div className="inline-flex items-center gap-2 rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-foreground">
            <span className="h-1.5 w-1.5 rounded-full bg-primary" />
            Your principle — built
          </div>
          <p className="mt-4 font-display text-balance text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
            Intelligence is rented.
            <br />
            <span className="text-primary">Memory is yours.</span>
          </p>
          <p className="mt-4 max-w-[640px] text-sm leading-6 text-muted-foreground">
            Bring your own intelligence — OpenAI, Anthropic, Gemini, or self-hosted. Spine doesn&apos;t sell you a model, it keeps your memory. <span className="font-semibold text-foreground">Every decision, every context, every outcome stays yours</span>, no matter which intelligence you rent tomorrow.
          </p>
          <div className="mt-6 flex flex-wrap gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-foreground px-3 py-1.5 text-[11px] font-semibold text-background">
              <span className="h-1.5 w-1.5 rounded-full bg-primary" /> BYO LLM — no lock-in
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5 text-[11px] font-medium text-foreground">
              Memory portable · export anytime
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5 text-[11px] font-medium text-foreground">
              We charge for flow, not tokens
            </span>
          </div>
        </div>

        {/* The split — rented vs owned */}
        <div className="mt-8 grid grid-cols-12 gap-3">
          <div className="col-span-12 lg:col-span-6 rounded-lg border border-border bg-card p-4 shadow-sm">
            <div className="flex items-center gap-2">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-muted text-[11px]">◐</span>
              <div className={recordTitleClass}>Intelligence — rented</div>
              <span className="ml-auto rounded-full bg-foreground px-2 py-1 text-[11px] font-bold uppercase tracking-[0.16em] text-background">Ephemeral</span>
            </div>
            <div className="mt-4">
              <div className="font-display text-2xl font-semibold tracking-tight text-foreground">You rent inference.</div>
              <div className="mt-1 text-sm leading-6 text-muted-foreground">Models are commodities. One vendor today, another tomorrow, a third next quarter. You pay them directly, swap anytime. Spine orchestrates, doesn&apos;t own.</div>
            </div>
            <div className="mt-4 flex flex-wrap gap-1.5">
              {INTELLIGENCE_PROVIDERS.map((p, i) => (
                <button
                  key={p.name}
                  onClick={() => setSelectedProvider(i)}
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${selectedProvider === i ? "bg-foreground text-background" : "bg-muted text-foreground hover:bg-accent"}`}
                >
                  <span className={`flex h-4 w-4 items-center justify-center rounded-full text-[11px] text-primary-foreground ${p.color}`}>{p.icon}</span>
                  {p.name}
                </button>
              ))}
            </div>
            <div className="mt-4 rounded-lg bg-muted p-4 text-sm leading-6">
              <div className="font-semibold text-foreground">Selected: {INTELLIGENCE_PROVIDERS[selectedProvider].name} — {INTELLIGENCE_PROVIDERS[selectedProvider].model}</div>
              <div className="mt-1 text-sm leading-6 text-muted-foreground">You bring your API key. Spine routes Twin, agents, and capabilities through it. Token cost is pass-through — we don&apos;t mark up intelligence.</div>
              <div className="mt-2 font-mono text-sm leading-6 text-muted-foreground">Your OpenAI bill: $0.03/1k tokens → you pay OpenAI directly</div>
            </div>
            <div className="mt-4 flex gap-2 text-sm leading-6">
              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--warning-muted)] px-2 py-1 font-medium text-[var(--warning-muted-foreground)]">⚡ Swap anytime</span>
              <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-1 font-medium text-foreground">No lock-in</span>
              <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-1 font-medium text-foreground">Pass-through pricing</span>
            </div>
          </div>

          <div className="col-span-12 lg:col-span-6 rounded-lg border border-primary/30 bg-primary/10 p-4">
            <div className="flex items-center gap-2">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary text-[11px] text-primary-foreground">⬣</span>
              <div className="text-sm font-semibold leading-6 tracking-tight text-foreground">Memory — yours</div>
              <span className="ml-auto rounded-full bg-primary px-2 py-1 text-[11px] font-bold uppercase tracking-[0.16em] text-primary-foreground">Permanent</span>
            </div>
            <div className="mt-4">
              <div className="font-display text-2xl font-semibold tracking-tight text-foreground">You own the memory.</div>
              <div className="mt-1 text-sm leading-6 text-foreground">Business context, continuity, work, evidence — everything Spine stores is yours. Export anytime, open format, no matter which intelligence you rented.</div>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-2">
              {MEMORY_LAYERS.map((m) => (
                <div key={m.label} className="rounded-lg border border-primary/30 bg-card p-4">
                  <div className="flex items-center gap-1.5">
                    <span className="flex h-5 w-5 items-center justify-center rounded-lg bg-primary text-[11px] text-primary-foreground">{m.icon}</span>
                    <span className="text-sm font-semibold leading-6 tracking-tight text-foreground">{m.label}</span>
                  </div>
                  <div className="mt-1 text-sm leading-6 text-muted-foreground">{m.desc}</div>
                </div>
              ))}
            </div>
            <div className="mt-4 rounded-lg bg-card p-4 text-sm leading-6">
              <div className="font-semibold text-foreground">Your memory, portable</div>
              <div className="mt-1 text-sm leading-6 text-muted-foreground">Switch model vendors? Memory stays. Cancel Spine? Export your continuity as JSON, take it anywhere. Intelligence is rented, memory is yours — forever.</div>
              <div className="mt-2 font-mono text-sm leading-6 text-primary">Your Spine export: continuity.json → 2.4M records, 18 months of decisions</div>
            </div>
            <div className="mt-4 flex gap-2 text-sm leading-6">
              <span className="inline-flex items-center gap-1 rounded-full bg-primary px-2 py-1 font-medium text-primary-foreground">✓ You own it</span>
              <span className="inline-flex items-center gap-1 rounded-full bg-card px-2 py-1 font-medium text-foreground ring-1 ring-primary/30">Export anytime</span>
              <span className="inline-flex items-center gap-1 rounded-full bg-card px-2 py-1 font-medium text-foreground ring-1 ring-primary/30">Open format</span>
            </div>
          </div>
        </div>

        {/* Architecture — how it works */}
        <div className="mt-6 rounded-lg border border-border bg-card p-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className={recordTitleClass}>Architecture — how rented intelligence meets owned memory</div>
            <Button type="button" size="sm" variant={showMemory ? "default" : "outline"} aria-pressed={showMemory} onClick={() => setShowMemory(!showMemory)}>
              {showMemory ? "Hide memory layer" : "Show memory layer"}
            </Button>
          </div>
          <div className="mt-6 grid grid-cols-12 gap-3">
            <div className="col-span-12 lg:col-span-4 rounded-lg border border-border bg-muted p-4">
              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-foreground text-xs text-background">◐</span>
                <div className="text-sm font-semibold leading-6 tracking-tight text-foreground">Intelligence Layer</div>
                <span className="ml-auto rounded-full bg-foreground px-2 py-0.5 text-[11px] font-bold text-background">RENTED</span>
              </div>
              <div className="mt-3 text-sm leading-6 text-muted-foreground">Customer&apos;s subscriptions — OpenAI, Anthropic, etc. Spine routes Twin and agents through them. Ephemeral, swappable.</div>
              <div className="mt-3 space-y-1.5">
                {INTELLIGENCE_PROVIDERS.slice(0, 3).map((p) => (
                  <div key={p.name} className="flex items-center gap-2 rounded-lg bg-card p-4 ring-1 ring-border">
                    <span className={`flex h-6 w-6 items-center justify-center rounded-lg text-xs text-primary-foreground ${p.color}`}>{p.icon}</span>
                    <div>
                      <div className="text-sm font-semibold leading-6 tracking-tight text-foreground">{p.name}</div>
                      <div className="text-sm leading-6 text-muted-foreground">{p.model} · rented</div>
                    </div>
                    <span className="ml-auto text-sm font-medium leading-6 text-muted-foreground">$0.03/1k</span>
                  </div>
                ))}
              </div>
              <div className="mt-3 text-sm font-medium leading-6 text-muted-foreground">→ You pay them directly</div>
            </div>

            <div className="col-span-12 lg:col-span-4 rounded-lg border border-primary/30 bg-primary/10 p-4">
              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary text-xs text-primary-foreground">⬣</span>
                <div className="text-sm font-semibold leading-6 tracking-tight text-foreground">Spine — Orchestration</div>
                <span className="ml-auto rounded-full bg-primary px-2 py-0.5 text-[11px] font-bold text-primary-foreground">YOURS</span>
              </div>
              <div className="mt-3 text-sm leading-6 text-foreground">Spine assembles context, routes to intelligence, captures memory. The fabric that makes rented intelligence useful.</div>
              <div className="mt-3 space-y-1.5">
                <div className="rounded-lg bg-card p-4 ring-1 ring-primary/30">
                  <div className="text-sm font-semibold leading-6 tracking-tight text-foreground">Context Assembly</div>
                  <div className="text-sm leading-6 text-muted-foreground">Gather business context → send to rented LLM</div>
                </div>
                <div className="rounded-lg bg-card p-4 ring-1 ring-primary/30">
                  <div className="text-sm font-semibold leading-6 tracking-tight text-foreground">Twin & Agents</div>
                  <div className="text-sm leading-6 text-muted-foreground">Invoke intelligence → get proposal → govern</div>
                </div>
                <div className="rounded-lg bg-card p-4 ring-1 ring-primary/30">
                  <div className="text-sm font-semibold leading-6 tracking-tight text-foreground">Continuity Capture</div>
                  <div className="text-sm leading-6 text-muted-foreground">Save decision + evidence → your memory</div>
                </div>
              </div>
              <div className="mt-3 text-sm font-medium leading-6 text-foreground">→ We orchestrate, you own</div>
            </div>

            <div className={`col-span-12 lg:col-span-4 rounded-lg border p-4 transition ${showMemory ? "border-primary/30 bg-primary text-primary-foreground" : "border-border bg-muted text-foreground"}`}>
              <div className="flex items-center gap-2">
                <span className={`flex h-7 w-7 items-center justify-center rounded-lg text-xs ${showMemory ? "bg-card text-primary" : "bg-foreground text-background"}`}>◈</span>
                <div className={`text-sm font-semibold leading-6 tracking-tight ${showMemory ? "text-primary-foreground" : "text-foreground"}`}>Memory Layer</div>
                <span className={`ml-auto rounded-full px-2 py-0.5 text-[11px] font-bold ${showMemory ? "bg-card text-primary" : "bg-foreground text-background"}`}>OWNED</span>
              </div>
              <div className={`mt-3 text-sm leading-6 ${showMemory ? "text-primary-foreground" : "text-muted-foreground"}`}>Your business context, continuity, work — stored in Spine, owned by you. Portable, exportable, forever.</div>
              <div className="mt-3 space-y-1.5">
                {MEMORY_LAYERS.slice(0, 3).map((m) => (
                  <div key={m.label} className={`rounded-lg p-4 ${showMemory ? "bg-background/15 ring-1 ring-primary-foreground/20" : "bg-card ring-1 ring-border"}`}>
                    <div className={`text-sm font-semibold leading-6 tracking-tight ${showMemory ? "text-primary-foreground" : "text-foreground"}`}>{m.label}</div>
                    <div className={`text-sm leading-6 ${showMemory ? "text-primary-foreground" : "text-muted-foreground"}`}>{m.desc}</div>
                  </div>
                ))}
              </div>
              <div className={`mt-3 text-sm font-medium leading-6 ${showMemory ? "text-primary-foreground" : "text-muted-foreground"}`}>→ You own it forever</div>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap gap-2 text-sm leading-6">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-foreground px-3 py-1.5 font-semibold text-background">
              <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground" /> Intelligence: rented, ephemeral
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-primary px-3 py-1.5 font-semibold text-primary-foreground">
              <span className="h-1.5 w-1.5 rounded-full bg-card" /> Memory: owned, permanent
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5 font-medium text-foreground">
              Spine: the fabric between them
            </span>
          </div>
        </div>
      </div>

      {/* Comparison table */}
      <div className="px-4 pb-4 lg:px-6">
        <div className="rounded-lg border border-border bg-card p-4 shadow-sm">
          <div className={recordTitleClass}>Rented vs Owned — side by side</div>
          <div className="mt-4 overflow-hidden rounded-lg border border-border">
            <div className="grid grid-cols-12 gap-0 bg-muted text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
              <div className="col-span-4 p-3">Aspect</div>
              <div className="col-span-4 p-3">Intelligence — rented</div>
              <div className="col-span-4 p-3 bg-primary/10 text-foreground">Memory — yours</div>
            </div>
            {COMPARISON.map((row, i) => (
              <div key={row.aspect} className={`grid grid-cols-12 gap-0 text-sm leading-6 ${i % 2 === 0 ? "bg-card" : "bg-muted"}`}>
                <div className="col-span-4 p-3 font-medium text-foreground">{row.aspect}</div>
                <div className="col-span-4 p-3 text-muted-foreground">{row.rented}</div>
                <div className="col-span-4 p-3 bg-primary/10 font-medium text-foreground">{row.owned}</div>
              </div>
            ))}
          </div>
          <div className="mt-4 grid grid-cols-12 gap-3">
            <div className="col-span-12 sm:col-span-6 rounded-lg bg-muted p-4">
              <div className={recordTitleClass}>What this means for pricing</div>
              <div className="mt-1 text-sm leading-6 text-muted-foreground">We don&apos;t charge for intelligence — you already pay OpenAI/Anthropic. We charge for <span className="font-semibold text-foreground">memory & flow</span>: records stored, events processed, continuity preserved. That&apos;s the value we create.</div>
            </div>
            <div className="col-span-12 sm:col-span-6 rounded-lg bg-primary/10 p-4">
              <div className="text-sm font-semibold leading-6 tracking-tight text-foreground">What this means for trust</div>
              <div className="mt-1 text-sm leading-6 text-foreground">Customer can leave any intelligence provider, never lose memory. Can leave Spine, take memory with them. <span className="font-semibold text-foreground">No lock-in anywhere</span> — that&apos;s why they trust us with their business context.</div>
            </div>
          </div>
        </div>
      </div>

      {/* Commercial model */}
      <div className="px-4 pb-4 lg:px-6">
        <div className="grid grid-cols-12 gap-3">
          <div className="col-span-12 lg:col-span-8 rounded-lg border border-border bg-card p-4 shadow-sm">
            <div className={recordTitleClass}>Commercial model — we charge for memory, not intelligence</div>
            <div className="mt-4 grid grid-cols-12 gap-3">
              <div className="col-span-12 sm:col-span-6 rounded-lg border border-border bg-muted p-4">
                <div className="text-sm font-semibold leading-6 tracking-tight text-muted-foreground">You pay them (intelligence)</div>
                <div className="mt-2 text-sm font-semibold leading-6 tracking-tight text-foreground">OpenAI / Anthropic / Google</div>
                <div className="mt-1 text-sm leading-6 text-muted-foreground">Your API keys, your bill, your choice. $0.03/1k tokens, pass-through. Swap anytime.</div>
                <div className="mt-3 rounded-lg bg-card p-4 text-sm leading-6">
                  <div className="font-mono text-muted-foreground">Per-token usage, billed by the vendor at their current list price</div>
                  <div className="font-mono text-muted-foreground">Customer holds the vendor account and the invoice</div>
                  <div className="mt-1 font-semibold text-foreground">→ You pay them directly</div>
                </div>
              </div>
              <div className="col-span-12 sm:col-span-6 rounded-lg border border-primary/30 bg-primary/10 p-4">
                <div className="text-sm font-semibold leading-6 tracking-tight text-foreground">You pay us (memory & flow)</div>
                <div className="mt-2 text-sm font-semibold leading-6 tracking-tight text-foreground">Spine — storage, flow, continuity</div>
                <div className="mt-1 text-sm leading-6 text-foreground">Records stored, events processed, continuity preserved. That&apos;s our value.</div>
                <div className="mt-3 rounded-lg bg-card p-4 text-sm leading-6">
                  <div className="font-mono text-muted-foreground">Records: $0.50/1k · Events: $0.30/1k</div>
                  <div className="font-mono text-muted-foreground">AI invocations: $2/1k (orchestration)</div>
                  <div className="mt-1 font-semibold text-primary">→ You pay us for memory</div>
                </div>
              </div>
            </div>
            <div className="mt-4 rounded-lg bg-foreground p-4 text-sm leading-6 text-background">
              <div className="font-semibold">Your principle, as pricing:</div>
              <div className="mt-1 text-sm leading-6 text-background/80">Intelligence is rented — customer brings their own LLM subscription, we don&apos;t mark it up. Memory is yours — we charge for storing and flowing your business context. That&apos;s fair, that&apos;s portable, that&apos;s why they trust us.</div>
              <div className="mt-3 flex flex-wrap gap-2 text-sm leading-6">
                <span className="rounded-full bg-card px-2.5 py-1 font-semibold text-foreground">Intelligence: pass-through</span>
                <span className="rounded-full bg-primary px-2.5 py-1 font-semibold text-primary-foreground">Memory: our product</span>
                <span className="rounded-full border border-border bg-muted px-2.5 py-1 font-medium text-muted-foreground">No double-charging</span>
              </div>
            </div>
          </div>
          <div className="col-span-12 lg:col-span-4 rounded-lg border border-border bg-card p-4 shadow-sm">
            <div className={recordTitleClass}>Why this wins</div>
            <div className="mt-4 space-y-3 text-sm leading-6 text-muted-foreground">
              <div className="flex gap-2">
                <span className="text-primary">→</span>
                <span><span className="font-semibold text-foreground">No lock-in:</span> Customer can swap model vendors tomorrow, memory stays. They trust us because we don&apos;t hold them hostage.</span>
              </div>
              <div className="flex gap-2">
                <span className="text-primary">→</span>
                <span><span className="font-semibold text-foreground">Cost control:</span> They see intelligence cost (their OpenAI bill) and memory cost (our flow bill) separately. No hidden markup.</span>
              </div>
              <div className="flex gap-2">
                <span className="text-primary">→</span>
                <span><span className="font-semibold text-foreground">Future-proof:</span> New model drops? They adopt it day one, we orchestrate it. We don&apos;t need to rebuild, they don&apos;t need to migrate.</span>
              </div>
            </div>
            <div className="mt-4 rounded-lg bg-primary/10 p-4 text-sm leading-6">
              <div className="font-semibold text-foreground">Your words, built:</div>
              <div className="mt-1 italic text-sm leading-6 text-foreground">&quot;Intelligence is rented and memory is yours&quot; — that&apos;s not a tagline, that&apos;s the architecture. Rented intelligence, owned memory, Spine in between.</div>
            </div>
            <div className="mt-4 flex gap-2">
              <Button asChild variant="outline" size="sm" className="flex-1">
                <Link href="/monitor/estate/pricing">Pricing</Link>
              </Button>
              <Button asChild size="sm" className="flex-1">
                <Link href="/monitor/estate/capabilities">Capabilities</Link>
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
