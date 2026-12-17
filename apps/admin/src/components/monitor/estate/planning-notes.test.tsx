/**
 * @vitest-environment jsdom
 */
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CapabilityArchitecture } from "./capability-architecture";
import { CommercialPlaybook } from "./commercial-playbook";
import { CumulativePlan } from "./cumulative-plan";
import { IntelligenceMemory } from "./intelligence-memory";
import { PricingStrategy } from "./pricing-strategy";
import { EstateHub } from "./estate-hub";
import { platformHref } from "@/lib/app-origins";

/** The Monitor section's own routes inside Admin; any other app-relative link would 404 here. */
const MONITOR_ROUTES = /^\/monitor\/(?:estate(?:\/(?:capabilities|commercial|cumulative-plan|intelligence|pricing))?|architecture|tailadmin-architecture)(?:[?#]|$)/;

function expectOneHeading(container: HTMLElement, title: string) {
  const headings = [...container.querySelectorAll("h1")].map((node) => node.textContent?.trim());
  expect(headings).toEqual([title]);
}

function hasClassToken(className: string | null | undefined, token: string) {
  return new RegExp(`(?:^|\\s)${token}(?:\\s|$)`).test(className ?? "");
}

function expectCardInset(node: Element | null | undefined) {
  const card = node?.closest("[class*='rounded-lg']");
  expect(hasClassToken(card?.className, "p-4")).toBe(true);
  expect(hasClassToken(card?.className, "p-3")).toBe(false);
  expect(hasClassToken(card?.className, "p-3.5")).toBe(false);
}

function expectConsoleTitle(container: HTMLElement, title: string) {
  const node = [...container.querySelectorAll("h2, h3, h4, div")].find((item) => item.textContent === title);
  expect(node?.className).toContain("text-sm");
  expect(node?.className).toContain("leading-6");
  expect(node?.className).toContain("font-semibold");
  expect(node?.className).not.toContain("text-[11px]");
  expect(node?.className).not.toContain("uppercase");
}

describe("estate planning notes", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("does not present unread traffic as a live commercial measurement", async () => {
    await act(async () => {
      root.render(<CommercialPlaybook />);
    });
    const text = container.textContent ?? "";
    expectOneHeading(container, "Commercial Playbook");
    expect(text).toContain("traffic and revenue are not measured");
    expect(text).not.toContain("1,030 uniques");
    expect(text).not.toContain("21k req/day");
    expect(text).not.toContain("% ready");
    expect(text).toContain("recorded 85");
    expect(container.querySelector(`a[href="${platformHref("/")}"]`)).not.toBeNull();
    expect(container.firstElementChild?.className).toContain("bg-background");
    expect(container.innerHTML).not.toContain("bg-[#0a0a0b]");
    expect(container.innerHTML).not.toContain("max-w-[1280px]");
    expect(container.innerHTML).not.toContain("text-[10px]");
    const target = [...container.querySelectorAll("div")].find((node) => node.textContent === "7 days");
    expect(target?.className).toContain("font-mono");
    expect(target?.className).toContain("text-lg");
    expectConsoleTitle(container, "Portfolio — grouped by how you sell it");
    expectConsoleTitle(container, "Pros");
    expectConsoleTitle(container, "What you need to build");
    const decision = [...container.querySelectorAll("div")].find((node) =>
      node.textContent?.startsWith("Don't rebuild Lovable"),
    );
    expect(decision?.className).toContain("leading-6");
    expect(decision?.className).not.toContain("leading-snug");
    const price = [...container.querySelectorAll("div")].find((node) => node.textContent === "$49-199/seat");
    expectCardInset(price);
    const recommended = [...container.querySelectorAll("span")].find((node) =>
      node.textContent?.includes("Recommended: A"),
    );
    const recommendedDot = recommended?.querySelector("span");
    expect(recommendedDot?.className).toContain("bg-success-muted-foreground");
    expect(recommendedDot?.className).not.toMatch(/(?:^|\s)bg-success(?:\s|$)/);
  });

  it("sends recorded prices to billing instead of a checkout button", async () => {
    await act(async () => {
      root.render(<PricingStrategy />);
    });
    const text = container.textContent ?? "";
    expectOneHeading(container, "Pricing Strategy");
    expect(text).toContain("Checkout is not on this page.");
    expect(text).toContain("Illustrative arithmetic");
    expect(text).not.toContain("Live estimate");
    expect(text).not.toContain("Start free — pay for flow");
    const billing = container.querySelector(`a[href="${platformHref("/admin/billing")}"]`);
    expect(billing).not.toBeNull();
    expect(billing?.className).toContain("bg-primary");
    expect(billing?.className).not.toContain("rounded-full");
    expect(container.querySelector("button")).toBeNull();
    const poster = [...container.querySelectorAll("p")].find((node) => node.textContent?.includes("Connectors are free."));
    expect(poster?.className).toContain("text-2xl");
    expect(poster?.className).toContain("sm:text-3xl");
    expect(poster?.parentElement?.parentElement?.className).toContain("py-4");
    expect(container.innerHTML).not.toContain("pt-8");
    expect(container.innerHTML).not.toContain("pt-10");
    expect(container.firstElementChild?.className).toContain("bg-background");
    expect(container.innerHTML).not.toContain("bg-[#0a0a0b]");
    expect(container.innerHTML).not.toContain("max-w-[1280px]");
    expect(container.innerHTML).not.toContain("text-[10px]");
    expect(container.innerHTML).not.toContain("bg-white");
    const flow = [...container.querySelectorAll("div")].find(
      (node) => node.textContent === "Unlimited connectors · pay for flow",
    );
    expect(flow?.className).toContain("text-sm");
    expect(flow?.className).toContain("leading-6");
    expect(flow?.className).not.toContain("text-[11px]");
    expectConsoleTitle(container, "Tiers — base + flow, not per-connector");
    expectConsoleTitle(container, "Your monthly estimate");
    expectConsoleTitle(container, "Per-connector pricing — why it fails");
    expectConsoleTitle(container, "Counts (you pay)");
    expectConsoleTitle(container, "Doesn't count (free)");
    const counted = [...container.querySelectorAll("div")].find(
      (node) => node.textContent === "• Record synced to Spine (contact, deal, ticket, invoice)",
    );
    expect(counted?.parentElement?.className).toContain("text-sm");
    expect(counted?.parentElement?.className).toContain("leading-6");
    expect(counted?.parentElement?.className).not.toContain("text-xs");
    const competitor = [...container.querySelectorAll("div")].find((node) =>
      node.textContent?.startsWith("Competitor: $50"),
    );
    expectCardInset(competitor);
    const billLines = [...container.querySelectorAll("div")].find((node) =>
      node.textContent?.startsWith("250k records"),
    );
    expectCardInset(billLines);
    for (const label of ["✓", "FREE", "≋", "METERED"]) {
      const mark = [...container.querySelectorAll("span")].find((node) => node.textContent === label);
      expect(mark?.className).toContain("bg-success-muted");
      expect(mark?.className).toContain("text-success-muted-foreground");
      expect(mark?.className).not.toContain("text-primary-foreground");
      expect(mark?.className).not.toMatch(/(?:^|\s)bg-success(?:\s|$)/);
    }
    const freeConnectors = [...container.querySelectorAll("span")].find((node) =>
      node.textContent?.includes("Connectors: unlimited, free"),
    );
    expect(freeConnectors?.className).toContain("bg-success-muted");
    expect(freeConnectors?.className).toContain("text-success-muted-foreground");
    expect(freeConnectors?.className).not.toContain("text-primary-foreground");
    expect(freeConnectors?.className).not.toMatch(/(?:^|\s)bg-success(?:\s|$)/);
    const eyebrow = [...container.querySelectorAll("div")].find((node) =>
      node.textContent?.includes("per-connector pricing is wrong"),
    );
    const eyebrowDot = eyebrow?.querySelector("span");
    expect(eyebrowDot?.className).toContain("bg-success-muted-foreground");
    expect(eyebrowDot?.className).not.toMatch(/(?:^|\s)bg-success(?:\s|$)/);
    const unlimited = [...container.querySelectorAll("span")].find((node) =>
      node.textContent?.includes("Unlimited connectors") && node.className.includes("bg-foreground"),
    );
    const unlimitedDot = unlimited?.querySelector("span");
    expect(unlimitedDot?.className).toContain("bg-success-muted");
    expect(unlimitedDot?.className).not.toMatch(/(?:^|\s)bg-success(?:\s|$)/);
  });

  it("does not sell a capability tier from the planning note", async () => {
    await act(async () => {
      root.render(<CapabilityArchitecture />);
    });
    expectOneHeading(container, "Capability Architecture");
    expect(container.textContent).toContain("recorded score");
    expect(container.textContent).not.toContain("% ready");
    const sales = [...container.querySelectorAll("button")].find(
      (button) => button.className.includes("bg-foreground") && button.textContent?.includes("Sales"),
    );
    const salesTitle = [...(sales?.querySelectorAll("div") ?? [])].find((node) => node.textContent === "Sales");
    expect(salesTitle?.className).toContain("text-background");
    expect(salesTitle?.className).not.toContain("text-white");
    const selectedChips = [...(sales?.querySelectorAll("span") ?? [])].filter((node) =>
      node.className.includes("bg-background/15"),
    );
    expect(selectedChips.length).toBeGreaterThan(0);
    for (const chip of selectedChips) {
      expect(chip.className).toContain("text-background");
      expect(chip.className).not.toContain("text-white");
    }
    const plane = [...container.querySelectorAll("div")].find(
      (node) => node.children.length === 0 && node.textContent?.includes("this is what you monetize"),
    );
    expect(plane?.className).toContain("text-sm");
    expect(plane?.className).toContain("leading-6");
    expect(plane?.className).not.toContain("text-[11px]");
    expectConsoleTitle(container, "13 role workbenches — click to see AI capabilities");
    expectConsoleTitle(container, "Tool plane — included");
    expectConsoleTitle(container, "Cognitive plane — the SKU");
    expectConsoleTitle(container, "Deploy");
    expectConsoleTitle(container, "Charge");
    const deploy = [...container.querySelectorAll("div")].find(
      (node) => node.childElementCount === 0 && node.textContent?.includes("same shell, filtered Work nav"),
    );
    expect(deploy?.className).toContain("text-sm");
    expect(deploy?.className).toContain("leading-6");
    expect(deploy?.className).not.toContain("text-xs");
    expectCardInset(deploy);
    const toolOnly = [...container.querySelectorAll("span")].find((node) => node.textContent === "Tool only");
    expectCardInset(toolOnly);
    const insight = [...container.querySelectorAll("div")].find((node) =>
      node.textContent?.startsWith("Don't sell 13 workbenches"),
    );
    expect(insight?.className).toContain("leading-6");
    expect(insight?.className).not.toContain("leading-snug");
    const tiers = [...container.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Commercial Tiers"),
    );
    expect(tiers).toBeDefined();
    await act(async () => {
      tiers?.click();
    });
    expect(container.textContent).toContain("Checkout is not on this page.");
    expectConsoleTitle(container, "Free user");
    expectConsoleTitle(container, "Enterprise");
    const enterprise = [...container.querySelectorAll("div")].find((node) =>
      node.textContent?.startsWith("All 13 + all AI"),
    );
    expect(enterprise?.className).toContain("text-primary-foreground");
    expect(enterprise?.className).not.toContain("text-primary-foreground/80");
    const freeUser = [...container.querySelectorAll("div")].find((node) =>
      node.textContent?.startsWith("Sees shell + 1 role"),
    );
    expect(freeUser?.className).toContain("text-sm");
    expect(freeUser?.className).toContain("leading-6");
    expect(freeUser?.className).not.toContain("text-xs");
    expectCardInset(freeUser);
    expect(container.querySelectorAll(`a[href="${platformHref("/admin/billing")}"]`).length).toBeGreaterThan(0);
    const estateHub = [...container.querySelectorAll('a[href="/monitor/estate"]')].find((node) => node.textContent?.trim() === "Estate Hub");
    expect(estateHub?.className).toContain("bg-background");
    expect(estateHub?.className).toContain("text-foreground");
    expect(container.firstElementChild?.className).toContain("bg-background");
    expect(container.innerHTML).not.toContain("bg-[#fafaf9]");
    expect(container.innerHTML).not.toContain("bg-zinc-900");
    expect(container.innerHTML).not.toContain("max-w-[1280px]");
    expect(container.innerHTML).not.toContain("bg-pink-500");
    expect(container.innerHTML).not.toContain("text-white");
    expect(container.innerHTML).not.toContain("text-[10px]");
  });

  it("does not mark recorded Vercel projects as currently live", async () => {
    await act(async () => {
      root.render(<CumulativePlan />);
    });
    const text = container.textContent ?? "";
    expectOneHeading(container, "Cumulative plan");
    expect(text).toContain("NOT A LIVE INVENTORY");
    expect(text).toContain("RECORDED");
    expect(text).toContain("~15 recorded addresses");
    expect(text).not.toContain("health, visitors");
    const badges = [...container.querySelectorAll("span")].map((node) => node.textContent?.trim());
    expect(badges).toContain("RECORDED");
    expect(badges).not.toContain("LIVE");
    const primaryCard = [...container.querySelectorAll("div")].find(
      (node) => node.className.includes("bg-foreground") && node.textContent?.includes("PRIMARY"),
    );
    const primaryName = [...(primaryCard?.querySelectorAll("span") ?? [])].find(
      (node) => node.textContent === "spineworkspace-live",
    );
    expect(primaryName?.className).toContain("text-background");
    expect(primaryName?.className).not.toContain("text-white");
    expect(hasClassToken(primaryCard?.className, "p-4")).toBe(true);
    expect(hasClassToken(primaryCard?.className, "p-3")).toBe(false);
    expect(container.firstElementChild?.className).toContain("bg-background");
    expect(container.innerHTML).not.toContain("bg-[#fafaf9]");
    expect(container.innerHTML).not.toContain("bg-zinc-900");
    expect(container.innerHTML).not.toContain("max-w-[1440px]");
    expect(container.innerHTML).not.toContain("text-[10px]");
    const repos = [...container.querySelectorAll("div")].find((node) => node.textContent === "59");
    expect(repos?.className).toContain("font-mono");
    expect(repos?.className).toContain("text-lg");
    const mainRepo = [...container.querySelectorAll("div")].find((node) => node.textContent === "5,390");
    expect(mainRepo?.className).toContain("font-mono");
    expect(mainRepo?.className).toContain("text-lg");
    expect(mainRepo?.className).not.toContain("text-foreground");
    const peak = [...container.querySelectorAll("div")].find((node) =>
      node.textContent?.startsWith("Peak day 2026-10-03"),
    );
    expect(peak?.className).toContain("text-sm");
    expect(peak?.className).toContain("leading-6");
    expect(peak?.className).not.toContain("text-[11px]");
    expectConsoleTitle(container, "Recorded notes · not rechecked");
    expectConsoleTitle(container, "Commits per month — spineworkspace-live (the monorepo)");
    const done = [...container.querySelectorAll("div")].find((node) => node.textContent?.startsWith("Done when:"));
    expect(hasClassToken(done?.className, "p-4")).toBe(true);
    expect(done?.className).not.toContain("px-2.5");
    const lane = [...container.querySelectorAll("div")].find(
      (node) => node.textContent === "A — Close the workbench loop (DO THIS FIRST)",
    );
    expectCardInset(lane);
    expectConsoleTitle(container, "The invariant");
    const invariant = [...container.querySelectorAll("div")].find(
      (node) => node.textContent === "Humans govern. AI helps. Spine preserves continuity.",
    );
    expect(invariant?.className).toContain("text-sm");
    expect(invariant?.className).not.toContain("text-[11px]");
    const openGap = [...container.querySelectorAll("span")].find((node) => node.textContent === "G-02");
    expect(openGap?.previousElementSibling?.className).toContain("bg-warning-muted-foreground");
    expect(openGap?.previousElementSibling?.className).not.toMatch(/(?:^|\s)bg-warning(?:\s|$)/);
  });

  it("gives the intelligence note one console heading", async () => {
    await act(async () => {
      root.render(<IntelligenceMemory />);
    });
    expectOneHeading(container, "Intelligence and memory");
    expect(container.textContent).toContain("does not measure model usage or memory size");
    expect(container.querySelector(`a[href="${platformHref("/")}"]`)).not.toBeNull();
    expect(container.firstElementChild?.className).toContain("bg-background");
    expect(container.innerHTML).not.toContain("bg-[#fafaf9]");
    expect(container.innerHTML).not.toContain("bg-zinc-900");
    expect(container.innerHTML).not.toContain("max-w-[1280px]");
    expect(container.innerHTML).not.toContain("text-[10px]");
    expect(container.innerHTML).not.toContain("tracking-widest");
    const pay = [...container.querySelectorAll("div")].find((node) => node.textContent === "→ You pay them directly");
    expect(pay?.className).toContain("text-sm");
    expect(pay?.className).toContain("leading-6");
    expect(pay?.className).not.toContain("text-[11px]");
    const bill = [...container.querySelectorAll("div")].find((node) =>
      node.textContent?.startsWith("Your OpenAI bill:"),
    );
    expect(bill?.className).toContain("text-sm");
    expect(bill?.className).not.toContain("text-[11px]");
    expectConsoleTitle(container, "Intelligence — rented");
    expectConsoleTitle(container, "Memory — yours");
    expectConsoleTitle(container, "Why this wins");
    expectConsoleTitle(container, "What this means for pricing");
    expectConsoleTitle(container, "What this means for trust");
    const memoryValue = [...container.querySelectorAll("div")].find((node) =>
      node.textContent?.startsWith("We don't charge for intelligence"),
    );
    expect(memoryValue?.className).toContain("text-sm");
    expect(memoryValue?.className).toContain("leading-6");
    expect(memoryValue?.className).not.toContain("text-xs");
    expectCardInset(memoryValue);
    const assembly = [...container.querySelectorAll("div")].find((node) => node.textContent === "Context Assembly");
    expectCardInset(assembly);
    expect(container.innerHTML).toContain("font-display");
    const owned = [...container.querySelectorAll("div")].filter((node) =>
      node.className.includes("bg-primary/10") && node.className.includes("font-medium"),
    );
    expect(owned).toHaveLength(5);
    for (const cell of owned) {
      expect(hasClassToken(cell.className, "text-foreground")).toBe(true);
      expect(hasClassToken(cell.className, "text-primary")).toBe(false);
    }
    const trust = [...container.querySelectorAll("div")].find((node) => node.textContent === "What this means for trust");
    expect(hasClassToken(trust?.className, "text-foreground")).toBe(true);
    expect(hasClassToken(trust?.className, "text-primary")).toBe(false);
    const memoryLayer = [...container.querySelectorAll("div")].find((node) =>
      node.textContent?.startsWith("Your business context, continuity, work"),
    );
    expect(memoryLayer?.className).toContain("text-primary-foreground");
    expect(memoryLayer?.className).not.toContain("text-primary-foreground/80");
  });

  it("keeps app-relative links on Monitor routes and sends Platform links to Platform", async () => {
    for (const Screen of [EstateHub, CapabilityArchitecture, CommercialPlaybook, CumulativePlan, IntelligenceMemory, PricingStrategy]) {
      await act(async () => {
        root.render(<Screen />);
      });
      const relative = [...container.querySelectorAll("a[href^='/']")].map((node) => node.getAttribute("href") ?? "");
      expect(relative.filter((href) => !MONITOR_ROUTES.test(href))).toEqual([]);
      expect(container.querySelector("a[href^='/control']")).toBeNull();
    }
  });
});
