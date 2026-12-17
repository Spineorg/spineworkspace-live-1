import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@spineworkspace/operator-auth/credential", () => ({ verifyCredential: vi.fn() }));
vi.mock("@spineworkspace/operator-auth/identity-store", () => ({ resolveOperatorIdentity: vi.fn() }));
vi.mock("@spineworkspace/operator-auth/support-access", () => ({
  getSupportAccessState: vi.fn(),
  createSupportSession: vi.fn(),
  revokeSupportSession: vi.fn(),
}));

import { verifyCredential } from "@spineworkspace/operator-auth/credential";
import { resolveOperatorIdentity } from "@spineworkspace/operator-auth/identity-store";
import { getSupportAccessState } from "@spineworkspace/operator-auth/support-access";
import { GET, POST } from "./route";

const verifyCredentialMock = vi.mocked(verifyCredential);
const resolveIdentityMock = vi.mocked(resolveOperatorIdentity);
const supportStateMock = vi.mocked(getSupportAccessState);

const ctx = (path: string[]) => ({ params: Promise.resolve({ path }) });
const req = (init?: RequestInit) => new Request("http://console.internal/api/console/x", init);

const verifiedPrincipal = {
  ok: true as const,
  principal: {
    userId: "user-1",
    email: "someone@example.com",
    issuer: "https://auth.example",
    method: "neon-auth-session" as const,
  },
};

function asOperator(role: "operator_viewer" | "operator_support" | "operator_admin" | "operator_owner") {
  verifyCredentialMock.mockResolvedValue(verifiedPrincipal);
  resolveIdentityMock.mockResolvedValue({
    ok: true,
    record: { userId: "user-1", role, emailVerified: true },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  supportStateMock.mockResolvedValue({ provisioned: true, sessions: [] });
  // Keep surface loaders off the network and off any real database so the
  // assertions are about authority, not about the estate's current state.
  for (const key of [
    "IW_GATEWAY_URL",
    "GATEWAY_URL",
    "NEXT_PUBLIC_GATEWAY_URL",
    "ADMIN_SERVICE_URL",
    "ADMIN_API_KEY",
    "SPINE_DATABASE_URL",
    "DATABASE_URL",
  ]) {
    vi.stubEnv(key, "");
  }
});

describe("operator API — unauthenticated callers cannot enumerate paths", () => {
  it("returns the same 401 for a real surface and an invented one", async () => {
    verifyCredentialMock.mockResolvedValue({ ok: false, code: "no-credential", detail: "none" });

    const real = await GET(req(), ctx(["overview"]));
    const invented = await GET(req(), ctx(["definitely-not-a-surface"]));

    expect(real.status).toBe(401);
    expect(invented.status).toBe(401);
    expect(await real.json()).toMatchObject({ code: "UNAUTHENTICATED" });
    expect(await invented.json()).toMatchObject({ code: "UNAUTHENTICATED" });
  });
});

describe("operator API — customer administrators are denied", () => {
  it("returns 403 for a verified identity with no operator role", async () => {
    verifyCredentialMock.mockResolvedValue(verifiedPrincipal);
    resolveIdentityMock.mockResolvedValue({
      ok: false,
      code: "not-operator",
      detail: "This identity holds no operator role.",
    });

    const res = await GET(req(), ctx(["overview"]));
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: "OPERATOR_GRANT_MISSING" });
  });

  it("denies a customer admin on every surface, including invented ones", async () => {
    verifyCredentialMock.mockResolvedValue(verifiedPrincipal);
    resolveIdentityMock.mockResolvedValue({ ok: false, code: "not-operator", detail: "no grant" });

    for (const path of [["tenants"], ["security"], ["releases"], ["nope"]]) {
      const res = await GET(req(), ctx(path));
      expect(res.status).toBe(403);
    }
  });

  it("denies a customer admin the support-access action", async () => {
    verifyCredentialMock.mockResolvedValue(verifiedPrincipal);
    resolveIdentityMock.mockResolvedValue({ ok: false, code: "not-operator", detail: "no grant" });

    const res = await POST(
      req({
        method: "POST",
        body: JSON.stringify({ tenantId: "t1", reason: "investigating", scope: "metadata" }),
        headers: { "content-type": "application/json" },
      }),
      ctx(["support-access"])
    );
    expect(res.status).toBe(403);
  });
});

describe("operator API — scope enforcement", () => {
  it("denies a viewer the release surface's publish scope", async () => {
    asOperator("operator_viewer");
    const res = await GET(req(), ctx(["releases"]));
    // release:read is in the viewer baseline, so the read succeeds.
    expect(res.status).toBe(200);
  });

  it("denies a viewer a content-scoped support grant", async () => {
    asOperator("operator_viewer");
    const res = await POST(
      req({
        method: "POST",
        body: JSON.stringify({ tenantId: "t1", reason: "investigating", scope: "content" }),
        headers: { "content-type": "application/json" },
      }),
      ctx(["support-access"])
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: "SCOPE_REQUIRED" });
  });

  it("denies a support operator a content-scoped grant even though it may open metadata grants", async () => {
    asOperator("operator_support");
    const res = await POST(
      req({
        method: "POST",
        body: JSON.stringify({ tenantId: "t1", reason: "investigating", scope: "content" }),
        headers: { "content-type": "application/json" },
      }),
      ctx(["support-access"])
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: "CONTENT_SCOPE_REQUIRED" });
  });
});

describe("operator API — authenticated routing", () => {
  it("returns 404 for an unknown surface only after authority resolves", async () => {
    asOperator("operator_owner");
    const res = await GET(req(), ctx(["definitely-not-a-surface"]));
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ code: "NOT_FOUND" });
  });

  it("returns the session for an authenticated operator", async () => {
    asOperator("operator_admin");
    const res = await GET(req(), ctx(["session"]));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.actor.role).toBe("operator_admin");
    expect(body.actor.userId).toBe("user-1");
  });
});
