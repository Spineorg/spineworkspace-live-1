import assert from "node:assert/strict";
import test from "node:test";

import { assembleContinuity } from "./continuity.ts";

test("assembleContinuity forwards grounding_context to continuity service", async () => {
  const requests: string[] = [];
  const env = {
    GATEWAY_CONNECTOR_AUTH_SECRET: "local-only-test-assertion",
    CONTINUITY: {
      fetch: async (url: string) => {
        requests.push(url);
        return new Response(
          JSON.stringify({
            tenantId: "tenant-123",
            role: null,
            scopes: { org: [], team: [], role: [], personal: [] },
            counts: { org: 0, team: 0, role: 0, personal: 0 },
            totalMemories: 0,
            generatedAt: "2026-10-02T00:00:00.000Z",
            businessContext: {},
          }),
          { status: 200 }
        );
      },
    },
  };

  await assembleContinuity(env as never, "tenant-123", {
    groundingContext: {
      objectiveId: "obj-b",
      goalId: "goal-b",
      kpiRefs: ["health_score"],
      chainComplete: true,
      freshness: "live",
    },
  });

  assert.equal(requests.length, 1);
  const url = new URL(requests[0]!);
  assert.ok(url.searchParams.get("grounding_context")?.includes("goal-b"));
});
