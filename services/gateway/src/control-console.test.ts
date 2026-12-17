import { describe, expect, it, vi } from "vitest";
import {
  verifyContextGatewayAssertion,
  digestContextRequestBody,
} from "@spineworkspace/context-contracts";
import { handleControlConsoleGateway } from "./control-console";
const scope = {
  tenantId: "ops",
  workspaceId: "ops-workspace",
  actorId: "operator",
  membershipRole: "admin",
  productSessionVerified: true,
};
const secret = "fixture-operator-assertion-secret";
const evidence = {
  version: "control-console.v1",
  view: "access",
  scope: { tenantId: scope.tenantId, workspaceId: scope.workspaceId, principalId: scope.actorId },
  observedAt: "2026-11-10T00:00:00Z",
  authority: {
    role: "operator",
    grantedAt: "2026-01-01T00:00:00Z",
    grantedBy: "reviewed-admin",
    expiresAt: null,
  },
  tenants: [],
  releases: [],
  incidents: [],
  events: [],
  truncated: false,
};
const request = (view = "access", body?: unknown, header = scope.workspaceId) =>
  new Request(`https://gateway.fixture/api/v1/control-console/${view}`, {
    method: body ? "POST" : "GET",
    headers: {
      "x-expected-workspace-id": header,
      "x-actor-id": "attacker",
      "x-iw-gateway-assertion": "untrusted",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
describe("Control Gateway ingress", () => {
  it("signs fresh exact-scope assertions and strips upstream fields", async () => {
    const fetch = vi.fn(async (req: Request) => {
      const claim = await verifyContextGatewayAssertion(
        secret,
        req.headers.get("x-iw-gateway-assertion") ?? ""
      );
      expect(claim).toMatchObject({
        principalId: scope.actorId,
        tenantId: scope.tenantId,
        workspaceId: scope.workspaceId,
        path: "/internal/control-console/access",
        method: "GET",
        bodyDigest: await digestContextRequestBody(""),
      });
      expect(req.headers.has("x-actor-id")).toBe(false);
      expect(req.headers.has("authorization")).toBe(false);
      return Response.json({ ...evidence, credentials: "private-test-token" });
    });
    const response = await handleControlConsoleGateway(request(), scope, {
      tenants: { fetch },
      assertionSecret: secret,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(evidence);
  });
  it("requires current product identity and exact workspace before forwarding", async () => {
    const fetch = vi.fn(async () => Response.json(evidence)),
      deps = { tenants: { fetch }, assertionSecret: secret };
    expect(
      (
        await handleControlConsoleGateway(
          request(),
          { ...scope, productSessionVerified: false },
          deps
        )
      ).status
    ).toBe(401);
    expect(
      (await handleControlConsoleGateway(request(), { ...scope, membershipRole: "member" }, deps))
        .status
    ).toBe(403);
    expect(
      (await handleControlConsoleGateway(request("access", undefined, "other"), scope, deps)).status
    ).toBe(409);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("retains owner denial, missing owner and invalid-evidence states", async () => {
    expect((await handleControlConsoleGateway(request(), scope, {})).status).toBe(503);
    expect(
      (
        await handleControlConsoleGateway(request(), scope, {
          assertionSecret: secret,
          tenants: { fetch: async () => Response.json({ error: "private" }, { status: 403 }) },
        })
      ).status
    ).toBe(403);
    expect(
      (
        await handleControlConsoleGateway(request(), scope, {
          assertionSecret: secret,
          tenants: {
            fetch: async () =>
              Response.json({ ...evidence, scope: { ...evidence.scope, principalId: "other" } }),
          },
        })
      ).status
    ).toBe(503);
  });
  it("rejects injected commands and binds valid commands to the signed body", async () => {
    const command = {
      operation: "create_incident",
      tenantId: "customer-a",
      title: "Fixture",
      severity: "low",
      reason: "Fixture evidence",
      requestKey: crypto.randomUUID(),
    };
    const fetch = vi.fn(async (req: Request) => {
      const raw = await req.text(),
        claim = await verifyContextGatewayAssertion(
          secret,
          req.headers.get("x-iw-gateway-assertion") ?? ""
        );
      expect(claim?.bodyDigest).toBe(await digestContextRequestBody(raw));
      expect(JSON.parse(raw)).toEqual(command);
      return Response.json({
        accepted: true,
        eventId: `pce_${crypto.randomUUID()}`,
        targetId: "inc_fixture",
        approvalToken: "private",
      });
    });
    expect(
      (
        await handleControlConsoleGateway(
          request("incidents", { ...command, actorId: "attacker" }),
          scope,
          { tenants: { fetch }, assertionSecret: secret }
        )
      ).status
    ).toBe(400);
    const response = await handleControlConsoleGateway(request("incidents", command), scope, {
      tenants: { fetch },
      assertionSecret: secret,
    });
    expect(response.status).toBe(200);
    expect(await response.text()).not.toContain("private");
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
