import { expect, it, vi } from "vitest";
import {
  digestContextRequestBody,
  verifyContextGatewayAssertion,
} from "@spineworkspace/context-contracts";
import { handleDomainRolesGateway } from "./domain-roles";
const scope = {
  tenantId: "tenant-a",
  workspaceId: "workspace-a",
  actorId: "actor-a",
  membershipRole: "owner",
  productSessionVerified: true,
};
const expected = {
  tenantId: scope.tenantId,
  workspaceId: scope.workspaceId,
  principalId: scope.actorId,
};
const command = {
  requestKey: "11111111-1111-4111-8111-111111111111",
  expectedRevision: "a".repeat(64),
  domainId: "sales",
  role: "viewer",
};
const request = (body?: unknown, header = scope.workspaceId) =>
  new Request("https://gateway/api/v1/access/domain-roles/member-b", {
    method: body ? "PUT" : "GET",
    headers: {
      "x-expected-workspace-id": header,
      "content-type": "application/json",
      "x-iw-gateway-assertion": "forged",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
it("binds the exact reviewed command to current verified actor and workspace", async () => {
  const fetch = vi.fn(async (request: Request) => {
    expect(
      await verifyContextGatewayAssertion(
        "fixture-domain-secret",
        request.headers.get("x-iw-gateway-assertion")!
      )
    ).toMatchObject({
      ...expected,
      method: "PUT",
      path: "/internal/domain-roles/member-b",
      bodyDigest: await digestContextRequestBody(JSON.stringify(command)),
    });
    return Response.json({
      scope: expected,
      memberId: "member-b",
      domainId: "sales",
      role: "viewer",
      decisionId: "decision-a",
    });
  });
  expect(
    (
      await handleDomainRolesGateway(request(command), scope, {
        tenants: { fetch },
        assertionSecret: "fixture-domain-secret",
      })
    ).status
  ).toBe(200);
});
it("rejects missing verified sessions, stale workspace and invalid command before owner dispatch", async () => {
  const fetch = vi.fn(),
    deps = { tenants: { fetch }, assertionSecret: "fixture-domain-secret" };
  expect(
    (
      await handleDomainRolesGateway(
        request(command),
        { ...scope, productSessionVerified: false },
        deps
      )
    ).status
  ).toBe(401);
  expect((await handleDomainRolesGateway(request(command, "foreign"), scope, deps)).status).toBe(
    409
  );
  expect(
    (await handleDomainRolesGateway(request({ ...command, permissions: ["*"] }), scope, deps))
      .status
  ).toBe(400);
  expect(fetch).not.toHaveBeenCalled();
});
it("rejects acknowledgements for another actor, target, domain or role", async () => {
  for (const patch of [
    { scope: { ...expected, principalId: "foreign" } },
    { memberId: "foreign" },
    { domainId: "finance" },
    { role: "contributor" },
  ]) {
    const fetch = vi.fn(async () =>
      Response.json({
        scope: expected,
        memberId: "member-b",
        domainId: "sales",
        role: "viewer",
        decisionId: "decision-a",
        ...patch,
      })
    );
    expect(
      (
        await handleDomainRolesGateway(request(command), scope, {
          tenants: { fetch },
          assertionSecret: "fixture-domain-secret",
        })
      ).status
    ).toBe(503);
  }
});
it("preserves owner denial and unavailable states instead of fabricating empty access", async () => {
  for (const status of [403, 409, 503]) {
    expect(
      (
        await handleDomainRolesGateway(request(), scope, {
          tenants: { fetch: async () => Response.json({}, { status }) },
          assertionSecret: "fixture-domain-secret",
        })
      ).status
    ).toBe(status);
  }
});

it.each(["member%2Fother", "mem%253Atenant%253Aprincipal", "member%3Fquery", "member%23fragment", "member%5Cother", "member%00", "member%", "member%3G", "x".repeat(241)])(
  "rejects invalid encoded membership segment %j before dispatch", async (id) => {
    const fetch = vi.fn();
    const response = await handleDomainRolesGateway(new Request(`https://gateway/api/v1/access/domain-roles/${id}`, {
      headers: { "x-expected-workspace-id": scope.workspaceId },
    }), scope, { tenants: { fetch }, assertionSecret: "fixture-domain-secret" });
    expect(response.status).toBe(404);
    expect(fetch).not.toHaveBeenCalled();
  }
);
