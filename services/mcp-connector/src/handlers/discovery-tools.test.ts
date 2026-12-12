import { describe, it, expect } from "vitest";
import { discoverCapabilities, discoverConnectors } from "./discovery-tools";

const env: any = {};
const log: any = { warn: () => {} };

describe("discover_capabilities", () => {
  it("resolves 'customer renewal' to the expected capability set", async () => {
    const out: any = await discoverCapabilities(
      { intent: "customer renewal", include_unavailable: false, limit: 25 },
      env,
      log
    );
    const ids = out.capabilities.map((c: any) => c.id);
    for (const want of [
      "crm.account.read",
      "crm.account.update",
      "crm.opportunity.read",
      "email.search",
      "calendar.events.read",
      "context.business.read",
    ])
      expect(ids).toContain(want);
  });

  it("exposes only lifecycle-eligible mcp_pool candidates by default", async () => {
    const out: any = await discoverCapabilities(
      { intent: "update account", include_unavailable: false, limit: 10 },
      env,
      log
    );
    const upd = out.capabilities.find((c: any) => c.id === "crm.account.update");
    for (const cand of upd.candidates) {
      if (cand.kind === "mcp_pool") expect(cand.eligible).toBe(true);
    }
    expect(upd.approval_required).toBe(true);
    expect(upd.risk_class).toBe("medium");
  });

  it("marks dormant integrations with include_unavailable", async () => {
    const out: any = await discoverCapabilities(
      { intent: "refund payment", include_unavailable: true, limit: 10 },
      env,
      log
    );
    const refund = out.capabilities.find((c: any) => c.id === "finance.refund.issue");
    const stripe = refund.candidates.find((c: any) => c.integration === "stripe");
    expect(stripe.lifecycle_state).toBe("disabled");
    expect(stripe.eligible).toBe(false);
  });
});

describe("discover_connectors", () => {
  it("returns persisted connectors with lifecycle states", async () => {
    const out: any = await discoverConnectors(
      { tenant_id: "iw-customer-zero", include_deprecated: false, limit: 200 },
      env,
      log
    );
    expect(out.persisted).toBeGreaterThan(60);
    expect(out.by_state.configured).toBeGreaterThan(30);
    const deprecated = out.connectors.filter((c: any) => c.lifecycle_state === "deprecated");
    expect(deprecated.length).toBe(0);
  });

  it("includes deprecated when asked", async () => {
    const out: any = await discoverConnectors(
      { tenant_id: "t", include_deprecated: true, limit: 200 },
      env,
      log
    );
    const ids = out.connectors.map((c: any) => c.id);
    expect(ids).toContain("memory");
    expect(ids).toContain("mcpflare");
  });
});
