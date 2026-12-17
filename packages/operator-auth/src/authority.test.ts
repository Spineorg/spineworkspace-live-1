import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./credential", () => ({ verifyCredential: vi.fn() }));
vi.mock("./identity-store", () => ({ resolveOperatorIdentity: vi.fn() }));
vi.mock("./support-access", () => ({ getSupportAccessState: vi.fn() }));

import { requireScope, resolveOperator } from "./authority";
import { verifyCredential } from "./credential";
import { resolveOperatorIdentity } from "./identity-store";
import { getSupportAccessState } from "./support-access";

const verifyCredentialMock = vi.mocked(verifyCredential);
const resolveIdentityMock = vi.mocked(resolveOperatorIdentity);
const supportStateMock = vi.mocked(getSupportAccessState);

const request = () => new Request("http://console.internal/api/console/overview");

const verifiedPrincipal = {
  ok: true as const,
  principal: {
    userId: "user-1",
    email: "operator@spine.example",
    issuer: "https://auth.example",
    method: "neon-auth-session" as const,
  },
};

const provisionedSupport = { provisioned: true as const, sessions: [] };

beforeEach(() => {
  vi.clearAllMocks();
  supportStateMock.mockResolvedValue(provisionedSupport);
});

describe("resolveOperator — fail-closed authority", () => {
  it("denies with 401 when no credential is presented", async () => {
    verifyCredentialMock.mockResolvedValue({
      ok: false,
      code: "no-credential",
      detail: "none",
    });

    const result = await resolveOperator(request());
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe(401);
    expect(result.code).toBe("UNAUTHENTICATED");
    // The identity store must not be consulted without a verified credential.
    expect(resolveIdentityMock).not.toHaveBeenCalled();
  });

  it("denies with 401 when the signature does not verify", async () => {
    verifyCredentialMock.mockResolvedValue({
      ok: false,
      code: "invalid-credential",
      detail: "bad signature",
    });

    const result = await resolveOperator(request());
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe(401);
    expect(result.code).toBe("INVALID_CREDENTIAL");
  });

  it("reports 503 rather than a denial when no issuer is configured", async () => {
    verifyCredentialMock.mockResolvedValue({
      ok: false,
      code: "verifier-unavailable",
      detail: "no issuer",
    });

    const result = await resolveOperator(request());
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe(503);
    expect(result.code).toBe("OPERATOR_AUTH_NOT_CONFIGURED");
  });

  it("denies a customer administrator with 403 — a customer role is not an operator grant", async () => {
    verifyCredentialMock.mockResolvedValue(verifiedPrincipal);
    resolveIdentityMock.mockResolvedValue({
      ok: false,
      code: "not-operator",
      detail: "This identity holds no operator role.",
    });

    const result = await resolveOperator(request());
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe(403);
    expect(result.code).toBe("OPERATOR_GRANT_MISSING");
  });

  it("denies a suspended identity with 403", async () => {
    verifyCredentialMock.mockResolvedValue(verifiedPrincipal);
    resolveIdentityMock.mockResolvedValue({
      ok: false,
      code: "banned",
      detail: "suspended",
    });

    const result = await resolveOperator(request());
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe(403);
    expect(result.code).toBe("IDENTITY_SUSPENDED");
  });

  it("reports 503 when the operator store cannot be read", async () => {
    verifyCredentialMock.mockResolvedValue(verifiedPrincipal);
    resolveIdentityMock.mockResolvedValue({
      ok: false,
      code: "unavailable",
      detail: "db down",
    });

    const result = await resolveOperator(request());
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe(503);
    expect(result.code).toBe("OPERATOR_STORE_UNAVAILABLE");
  });

  it("grants an operator and derives scopes from the recorded role", async () => {
    verifyCredentialMock.mockResolvedValue(verifiedPrincipal);
    resolveIdentityMock.mockResolvedValue({
      ok: true,
      record: {
        userId: "user-1",
        email: "operator@spine.example",
        name: "Operator",
        role: "operator_support",
        emailVerified: true,
      },
    });

    const result = await resolveOperator(request());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.actor.role).toBe("operator_support");
    expect(result.actor.scopes).toContain("support:grant");
    expect(result.actor.scopes).not.toContain("support:content");
    expect(result.actor.scopes).not.toContain("data:content");
  });
});

describe("requireScope", () => {
  const grant = {
    ok: true as const,
    actor: {
      userId: "user-1",
      role: "operator_viewer" as const,
      scopes: ["estate:read", "tenant:read"] as const,
      method: "neon-auth-session" as const,
      issuer: "https://auth.example",
    },
    support: provisionedSupport,
  };

  it("allows a scope the role holds", () => {
    expect(requireScope({ ...grant, actor: { ...grant.actor, scopes: [...grant.actor.scopes] } }, "estate:read")).toBeNull();
  });

  it("denies a scope the role does not hold", () => {
    const denial = requireScope(
      { ...grant, actor: { ...grant.actor, scopes: [...grant.actor.scopes] } },
      "release:publish"
    );
    expect(denial).not.toBeNull();
    expect(denial?.status).toBe(403);
    expect(denial?.code).toBe("SCOPE_REQUIRED");
  });
});
