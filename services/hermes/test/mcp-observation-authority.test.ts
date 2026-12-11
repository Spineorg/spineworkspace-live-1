import { describe, expect, it } from "vitest";
import type { ProviderDispatch } from "@spineworkspace/capability";
import { MCPPoolCapabilityAdapter } from "../src/mcp-pool-adapter";

const request = {
  toolCapabilityId: "host.tool@1",
  connectionId: "connection-a",
  idempotencyKey: "intent-a",
  normalizedInput: {},
  plan: {
    id: "plan-a",
    tenantId: "tenant-a",
    workspaceId: "workspace-a",
    actorId: "user-a",
    correlationId: "trace-a",
    expectedEffects: [],
  },
} as unknown as ProviderDispatch;

describe("MCP response claims cannot self-verify", () => {
  it("sends the approved principal in the Pool's userId contract", async () => {
    let received: any;
    const adapter = new MCPPoolCapabilityAdapter(
      "host.tool@1",
      {
        fetch: async (req) => {
          received = await req.json();
          return Response.json({ success: true, data: { provider_reference: "record-a" } });
        },
      },
      "pool-key"
    );
    const result = await adapter.dispatch(request);
    expect(result.acknowledged).toBe(true);
    expect(received.context).toMatchObject({
      userId: "user-a",
      actorId: "user-a",
      tenantId: "tenant-a",
      connectionId: "connection-a",
      executionPlanId: "plan-a",
    });
  });

  it("does not accept observed_effects returned by the write executor as readback", async () => {
    const adapter = new MCPPoolCapabilityAdapter(
      "host.tool@1",
      {
        fetch: async () => {
          return Response.json({
            success: true,
            data: {
              provider_reference: "record-a",
              observed_effects: [
                {
                  kind: "crm_account",
                  operation: "update",
                  targetType: "account",
                  targetId: "record-a",
                  observedAt: new Date().toISOString(),
                  source: "provider_read_back",
                  attributes: { status: "verified" },
                },
              ],
            },
          });
        },
      },
      "pool-key"
    );
    const dispatch = await adapter.dispatch(request);
    expect(dispatch.acknowledged).toBe(true);
    expect(await adapter.observe(request, dispatch)).toEqual([]);
  });
});
