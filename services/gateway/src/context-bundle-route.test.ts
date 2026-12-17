import { describe, expect, it } from "vitest";
import { routeProjectionRequest, type AuthenticatedProjectionContext } from "./projections";

const AUTHORIZED_CONTEXT: AuthenticatedProjectionContext = {
  tenantId: "tenant-verified",
  workspaceId: "ws-verified",
  principalId: "user-verified",
  hostname: "platform.spineworkspace.com",
  roleIds: ["tenant-admin"],
  departmentIds: ["customer-success", "sales"],
  industryId: "saas",
  permissions: ["platform:read", "domain-role:customer-success:viewer"],
  entitlements: ["platform.core"],
  effectiveCapabilities: ["spine.read"],
  fieldPolicy: { allowedFieldIds: [], deniedFieldIds: [] },
  contextLimits: {
    maxEntities: 100,
    maxRelationships: 500,
    relationshipDepth: 2,
    maxFields: 50,
    maxContextBytes: 131072,
  },
  interaction: {
    materialSignal: false,
    pendingProposalId: null,
    canApprovePendingProposal: false,
  },
  executableBindings: [],
  policySnapshotId: "policy-snap-v1",
};

describe("Gateway /api/v1/projections/context-bundle", () => {
  it("fails closed with 401 when authenticated projection context is missing", async () => {
    const res = await routeProjectionRequest(
      new Request("https://gateway.spineworkspace.com/api/v1/projections/context-bundle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ domain: "platform" }),
      }),
      {} as never
    );
    expect(res.status).toBe(401);
  });

  it("ignores spoofed tenantId/workspaceId and emits deterministic Context Bundle envelope", async () => {
    const res = await routeProjectionRequest(
      new Request("https://gateway.spineworkspace.com/api/v1/projections/context-bundle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenantId: "spoofed-tenant",
          workspaceId: "spoofed-ws",
          domain: "customer-success",
          sourceVersion: "spine-v2",
        }),
      }),
      {} as never,
      AUTHORIZED_CONTEXT
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      bundle: {
        contractVersion: string;
        tenantId: string;
        workspaceId: string;
        domain: string;
        invalidationCheckpoint: string;
        surfaces: string[];
        provenance: { owner: string; authoritative: boolean; gatewayResolved: boolean };
      };
    };
    expect(body.ok).toBe(true);
    expect(body.bundle.contractVersion).toBe("2026-11-28.context-bundle.v1");
    expect(body.bundle.tenantId).toBe("tenant-verified");
    expect(body.bundle.workspaceId).toBe("ws-verified");
    expect(body.bundle.domain).toBe("customer-success");
    expect(body.bundle.invalidationCheckpoint).toMatch(/^cp:spine-v2:[0-9a-f]{8}$/);
    expect(body.bundle.surfaces).toEqual(["platform", "agentic-home", "mcp", "workbench"]);
    expect(body.bundle.provenance.owner).toBe("services/projection");
    expect(body.bundle.provenance.authoritative).toBe(true);
    expect(body.bundle.provenance.gatewayResolved).toBe(true);
  });

  it("denies an unpermitted domain with 403", async () => {
    const res = await routeProjectionRequest(
      new Request("https://gateway.spineworkspace.com/api/v1/projections/context-bundle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ domain: "finance" }),
      }),
      {} as never,
      AUTHORIZED_CONTEXT
    );
    expect(res.status).toBe(403);
  });
});
