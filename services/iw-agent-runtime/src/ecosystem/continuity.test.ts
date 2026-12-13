import assert from "node:assert/strict";
import test from "node:test";

import { continuityContext, type ContinuityBundle } from "./continuity.ts";

function bundle(): ContinuityBundle {
  return {
    tenantId: "tenant-123",
    role: "ACCOUNT_SUCCESS",
    scopes: {
      org: [],
      team: [],
      role: [],
      personal: [],
    },
    counts: { org: 0, team: 0, role: 0, personal: 0 },
    totalMemories: 0,
    generatedAt: "2026-08-06T00:00:00.000Z",
    businessContext: {
      domains: ["customer_success", "revenue"],
      industry: "saas",
      market_position: "leader",
      strategic_priority: "retention",
    },
  };
}

test("Twin grounding includes governed business context even before memory accumulates", () => {
  const context = continuityContext(bundle());

  assert.match(context, /Tenant Business Context \(governed dimensions\):/);
  assert.match(context, /domains: customer_success, revenue/);
  assert.match(context, /industry: saas/);
  assert.match(context, /market_position: leader/);
  assert.match(context, /strategic_priority: retention/);
});
