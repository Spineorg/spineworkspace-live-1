import { describe, expect, it, vi } from "vitest";
import {
  digestContextRequestBody,
  verifyContextGatewayAssertion,
} from "@spineworkspace/context-contracts";
import { handleAccessGrantsGateway } from "./access-grants";
const scope = {
  tenantId: "tenant-a",
  workspaceId: "workspace-a",
  actorId: "actor-a",
  membershipRole: "member",
  productSessionVerified: true,
};
const expected = {
  tenantId: scope.tenantId,
  workspaceId: scope.workspaceId,
  principalId: scope.actorId,
};
const evidence = {
  version: "access-grants.v1",
  kind: "continuity_consent",
  appliesTo: "organization",
  scope: expected,
  observedAt: "2026-11-10T12:00:00Z",
  records: [],
  truncated: false,
};
const secret = "fixture-access-assertion-secret",
  command = { requestKey: "11111111-1111-4111-8111-111111111111" };
const request = (suffix = "", body?: unknown, headers: Record<string, string> = {}) =>
  new Request(`https://gateway.fixture/api/v1/access/grants${suffix}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      "content-type": "application/json",
      "x-expected-workspace-id": scope.workspaceId,
      "x-actor-id": "forged",
      "x-iw-gateway-assertion": "forged",
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
describe("access consent Gateway", () => {
  it("signs exact current member scope without forwarding caller assertions or credentials", async () => {
    const fetch = vi.fn(async (req: Request) => {
      expect(
        await verifyContextGatewayAssertion(secret, req.headers.get("x-iw-gateway-assertion") || "")
      ).toMatchObject({
        tenantId: scope.tenantId,
        workspaceId: scope.workspaceId,
        principalId: scope.actorId,
        method: "GET",
        path: "/internal/access-grants",
        bodyDigest: await digestContextRequestBody(""),
      });
      expect(req.headers.has("x-actor-id")).toBe(false);
      expect(req.headers.has("authorization")).toBe(false);
      return Response.json(evidence);
    });
    const response = await handleAccessGrantsGateway(request(), scope, {
      tenants: { fetch },
      assertionSecret: secret,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(evidence);
    expect(response.headers.get("cache-control")).toContain("no-store");
  });
  it("does not let nonproduct, unscoped, stale or guest requests reach the owner", async () => {
    const fetch = vi.fn(),
      deps = { tenants: { fetch }, assertionSecret: secret };
    expect(
      (
        await handleAccessGrantsGateway(
          request(),
          { ...scope, productSessionVerified: false },
          deps
        )
      ).status
    ).toBe(401);
    expect(
      (await handleAccessGrantsGateway(request(), { ...scope, membershipRole: "guest" }, deps))
        .status
    ).toBe(403);
    for (const value of ["", "other"])
      expect(
        (
          await handleAccessGrantsGateway(
            request("", undefined, { "x-expected-workspace-id": value }),
            scope,
            deps
          )
        ).status
      ).toBe(409);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("binds strict revocation to the exact body and returns acknowledgement only", async () => {
    const fetch = vi.fn(async (req: Request) => {
      expect(
        await verifyContextGatewayAssertion(secret, req.headers.get("x-iw-gateway-assertion") || "")
      ).toMatchObject({
        method: "POST",
        path: "/internal/access-grants/con_a/revoke",
        bodyDigest: await digestContextRequestBody(await req.text()),
      });
      return Response.json({ scope: expected, grantId: "con_a", revocationId: "con_revoked" });
    });
    const deps = { tenants: { fetch }, assertionSecret: secret };
    expect(
      (
        await handleAccessGrantsGateway(
          request("/con_a/revoke", { ...command, principalId: "other" }),
          scope,
          deps
        )
      ).status
    ).toBe(400);
    expect(
      (
        await handleAccessGrantsGateway(
          request("/con_a/revoke", command, { "content-type": "text/plain" }),
          scope,
          deps
        )
      ).status
    ).toBe(415);
    expect(
      (
        await handleAccessGrantsGateway(
          request("/con_a/revoke", { requestKey: "x".repeat(2000) }),
          scope,
          deps
        )
      ).status
    ).toBe(400);
    expect(
      (await handleAccessGrantsGateway(request("/con_a/revoke", command), scope, deps)).status
    ).toBe(200);
    expect(fetch).toHaveBeenCalledOnce();
  });
  it("rejects foreign/malformed evidence and preserves owner denial without fake empty state", async () => {
    for (const value of [{}, { ...evidence, scope: { ...expected, principalId: "other" } }])
      expect(
        (
          await handleAccessGrantsGateway(request(), scope, {
            tenants: { fetch: async () => Response.json(value) },
            assertionSecret: secret,
          })
        ).status
      ).toBe(503);
    expect(
      (
        await handleAccessGrantsGateway(request(), scope, {
          tenants: { fetch: async () => Response.json({}, { status: 403 }) },
          assertionSecret: secret,
        })
      ).status
    ).toBe(403);
    expect(
      (
        await handleAccessGrantsGateway(request("/con_other"), scope, {
          tenants: { fetch: async () => Response.json(evidence) },
          assertionSecret: secret,
        })
      ).status
    ).toBe(503);
  });
});
