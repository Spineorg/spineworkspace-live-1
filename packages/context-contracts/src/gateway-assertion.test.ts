import { describe, expect, it } from "vitest";
import * as gatewayAssertion from "./gateway-assertion.js";

import {
  digestContextRequestBody,
  signContextGatewayAssertion,
  verifyContextGatewayAssertion,
  type ContextGatewayAssertionClaim,
} from "./gateway-assertion.js";

describe("context-specific Gateway assertion", () => {
  it("canonicalizes nested object keys while preserving semantic array order", () => {
    const canonicalize = (gatewayAssertion as unknown as Record<string, unknown>)
      .canonicalizeContextAssertionValue;

    expect(canonicalize).toBeTypeOf("function");
    if (typeof canonicalize !== "function") return;
    expect(canonicalize({ z: { second: 2, first: 1 }, semantic: ["second", "first"] })).toBe(
      '{"semantic":["second","first"],"z":{"first":1,"second":2}}'
    );
    expect(canonicalize({ z: { first: 1, second: 2 }, semantic: ["first", "second"] })).not.toBe(
      '{"semantic":["second","first"],"z":{"first":1,"second":2}}'
    );
  });

  it("produces one claim for reordered keys and authority-set input order", async () => {
    const bodyDigest = await digestContextRequestBody("{}");
    const first: ContextGatewayAssertionClaim = {
      version: "context-gateway.v1",
      nonce: "nonce-canonical",
      issuedAt: Date.now() - 1_000,
      expiresAt: Date.now() + 30_000,
      method: "POST",
      path: "/v1/tenants/tenant-a/context:fetch",
      bodyDigest,
      tenantId: "tenant-a",
      principalId: "principal-a",
      sessionId: "session-a",
      workspaceId: "workspace-a",
      roles: ["member", "admin"],
      permissions: ["memory:read", "context:read"],
    };
    const reordered: ContextGatewayAssertionClaim = {
      permissions: [" context:read ", "memory:read", "context:read"],
      roles: ["admin", " member ", "admin"],
      workspaceId: "workspace-a",
      sessionId: "session-a",
      principalId: "principal-a",
      tenantId: "tenant-a",
      bodyDigest,
      path: "/v1/tenants/tenant-a/context:fetch",
      method: "POST",
      expiresAt: first.expiresAt,
      issuedAt: first.issuedAt,
      nonce: "nonce-canonical",
      version: "context-gateway.v1",
    };

    const firstAssertion = await signContextGatewayAssertion("context-only-secret", first);
    const reorderedAssertion = await signContextGatewayAssertion("context-only-secret", reordered);

    expect(reorderedAssertion).toBe(firstAssertion);
    await expect(
      verifyContextGatewayAssertion("context-only-secret", reorderedAssertion)
    ).resolves.toEqual({
      ...first,
      roles: ["admin", "member"],
      permissions: ["context:read", "memory:read"],
    });
  });

  it("authenticates the exact method, path, body digest, and derived authority", async () => {
    const claim: ContextGatewayAssertionClaim = {
      version: "context-gateway.v1",
      nonce: "nonce-1",
      issuedAt: Date.now() - 1_000,
      expiresAt: Date.now() + 30_000,
      method: "POST",
      path: "/v1/tenants/tenant-a/context:fetch",
      bodyDigest: await digestContextRequestBody('{"selection":"account-a"}'),
      tenantId: "tenant-a",
      principalId: "principal-a",
      sessionId: "session-a",
      workspaceId: "workspace-a",
      roles: ["member"],
      permissions: ["context:read"],
    };

    const assertion = await signContextGatewayAssertion("context-only-secret", claim);

    await expect(verifyContextGatewayAssertion("context-only-secret", assertion)).resolves.toEqual(
      claim
    );
  });

  it("rejects authentication material changed after signing", async () => {
    const assertion = await signContextGatewayAssertion("context-only-secret", {
      version: "context-gateway.v1",
      nonce: "nonce-1",
      issuedAt: Date.now() - 1_000,
      expiresAt: Date.now() + 30_000,
      method: "POST",
      path: "/v1/tenants/tenant-a/context:fetch",
      bodyDigest: await digestContextRequestBody("{}"),
      tenantId: "tenant-a",
      principalId: "principal-a",
      sessionId: "session-a",
      roles: ["member"],
      permissions: ["context:read"],
    });
    const [payload, signature] = assertion.split(".");
    const changedSignature = `${signature.startsWith("A") ? "B" : "A"}${signature.slice(1)}`;

    await expect(
      verifyContextGatewayAssertion("context-only-secret", `${payload}.${changedSignature}`)
    ).resolves.toBeNull();
  });

  it("rejects a semantic claim value changed without a new signature", async () => {
    const assertion = await signContextGatewayAssertion("context-only-secret", {
      version: "context-gateway.v1",
      nonce: "nonce-semantic",
      issuedAt: Date.now() - 1_000,
      expiresAt: Date.now() + 30_000,
      method: "POST",
      path: "/v1/tenants/tenant-a/context:fetch",
      bodyDigest: await digestContextRequestBody("{}"),
      tenantId: "tenant-a",
      principalId: "principal-a",
      sessionId: "session-a",
      roles: ["member"],
      permissions: ["context:read"],
    });
    const [payload, signature] = assertion.split(".");
    const changed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Record<
      string,
      unknown
    >;
    changed.path = "/v1/tenants/tenant-a/different";
    const changedPayload = Buffer.from(JSON.stringify(changed)).toString("base64url");

    await expect(
      verifyContextGatewayAssertion("context-only-secret", `${changedPayload}.${signature}`)
    ).resolves.toBeNull();
  });
});
