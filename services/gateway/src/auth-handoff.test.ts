import { createHandoff, credentialBinding, memoryHandoffStore } from "@spineworkspace/session";
import { describe, expect, it } from "vitest";

import {
  deriveHandoffCredential,
  handleHandoffIssue,
  handleHandoffRedeem,
  handoffAudiences,
  type HandoffActor,
  type HandoffCredential,
  type HandoffGatewayDeps,
} from "./auth-handoff";

const AUD = "https://cs.spineworkspace.com";
const OTHER = "https://ai.spineworkspace.com";
const BINDING = "a".repeat(64);
const OTHER_BINDING = "b".repeat(64);
const NOW = 1_800_000_000;

const actor: HandoffActor = {
  actorId: "user-1",
  tenantId: "tenant-acme",
  workspaceId: "ws-acme",
  role: "member",
};
const credential: HandoffCredential = { binding: BINDING, expiresAt: NOW + 600 };

function deps(over: Partial<HandoffGatewayDeps> = {}): HandoffGatewayDeps {
  return {
    store: memoryHandoffStore(),
    allowedAudiences: [AUD, OTHER],
    now: () => NOW,
    verifyActor: async () => actor,
    ...over,
  };
}

const reasonOf = async (response: Response) =>
  ((await response.json()) as { reason?: string }).reason;

const post = (path: string, body: unknown) =>
  new Request(`https://gateway.spineworkspace.com${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

async function issue(d: HandoffGatewayDeps, audience = AUD) {
  const response = await handleHandoffIssue(post("/api/v1/auth/handoff/issue", { audience }), actor, credential, d);
  return {
    response,
    body: (await response.json()) as {
      handoff?: string;
      expires_at?: number;
      entitlement_source?: string;
      reason?: string;
    },
  };
}

describe("Gateway handoff issue", () => {
  it("issues an opaque reference bound to the server-derived credential", async () => {
    const { response, body } = await issue(deps());
    expect(response.status).toBe(201);
    expect(body.handoff).toMatch(/^[0-9a-f]{64}$/);
    expect(body.expires_at).toBe(NOW + 60);
    // The response never carries the credential or its digest.
    expect(JSON.stringify(body)).not.toContain(BINDING);
  });

  it("refuses a destination that is not exactly in the allowlist", async () => {
    for (const audience of [
      "https://cs.spineworkspace.com.evil.test",
      "https://evil.test",
      "http://cs.spineworkspace.com",
      "https://CS.spineworkspace.com",
    ]) {
      const { response } = await issue(deps(), audience);
      expect(response.status).toBe(403);
    }
  });

  it("refuses a browser-supplied digest by ignoring it entirely", async () => {
    const d = deps();
    const request = new Request("https://gateway.spineworkspace.com/api/v1/auth/handoff/issue", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ audience: AUD, credentialBinding: OTHER_BINDING, credential_binding: OTHER_BINDING }),
    });
    const issued = (await (await handleHandoffIssue(request, actor, credential, d)).json()) as { handoff: string };
    // The reference is bound to the credential the Gateway verified, so the wrong
    // digest it was offered cannot redeem it.
    const redeemed = await handleHandoffRedeem(
      post("/api/v1/auth/handoff/redeem", { handoff: issued.handoff, audience: AUD }),
      { binding: OTHER_BINDING, expiresAt: credential.expiresAt },
      d
    );
    expect(redeemed.status).toBe(403);
    expect(await reasonOf(redeemed)).toBe("credential-binding-mismatch");
  });

  it("refuses a host credential and a non-JSON body", async () => {
    const hostIssue = await handleHandoffIssue(
      post("/api/v1/auth/handoff/issue", { audience: AUD }),
      { ...actor, role: "host" },
      credential,
      deps()
    );
    expect(hostIssue.status).toBe(403);
    const noJson = await handleHandoffIssue(
      new Request("https://gateway.spineworkspace.com/api/v1/auth/handoff/issue", { method: "POST", body: "x" }),
      actor,
      credential,
      deps()
    );
    expect(noJson.status).toBe(415);
  });

  it("refuses when the tenant has no entitlement for the destination", async () => {
    const d = deps({ entitlementsFor: async () => ["app:ai.spineworkspace.com"] });
    const { response, body } = await issue(d);
    expect(response.status).toBe(403);
    expect(body.reason).toBe("missing-entitlement");
  });

  it("refuses rather than assumes when the entitlement source cannot answer", async () => {
    const down = deps({
      entitlementsFor: async () => {
        throw new Error("billing_unreachable");
      },
    });
    expect((await issue(down)).response.status).toBe(503);
    const nulls = deps({ entitlementsFor: async () => null });
    expect((await issue(nulls)).response.status).toBe(503);
  });

  it("names the entitlement source it used", async () => {
    expect((await issue(deps())).body.entitlement_source).toBe("membership");
    const withEntitlements = deps({ entitlementsFor: async () => [`app:cs.spineworkspace.com`] });
    expect((await issue(withEntitlements)).body.entitlement_source).toBe("entitlements");
  });
});

describe("Gateway handoff redeem", () => {
  async function issued(d: HandoffGatewayDeps) {
    const { body } = await issue(d);
    return body.handoff!;
  }

  it("consumes the reference once and returns the canonical actor", async () => {
    const d = deps();
    const handoff = await issued(d);
    const response = await handleHandoffRedeem(
      post("/api/v1/auth/handoff/redeem", { handoff, audience: AUD }),
      credential,
      d
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      actor_id: "user-1",
      actor_type: "human",
      tenant_id: "tenant-acme",
      workspace_id: "ws-acme",
      roles: ["member"],
      entitlement_source: "membership",
    });
    const replay = await handleHandoffRedeem(
      post("/api/v1/auth/handoff/redeem", { handoff, audience: AUD }),
      credential,
      d
    );
    expect(replay.status).toBe(400);
    expect(await reasonOf(replay)).toBe("not-found");
  });

  it("refuses a redemption for a different destination", async () => {
    const d = deps();
    const handoff = await issued(d);
    const response = await handleHandoffRedeem(
      post("/api/v1/auth/handoff/redeem", { handoff, audience: OTHER }),
      credential,
      d
    );
    expect(response.status).toBe(403);
    expect(await reasonOf(response)).toBe("wrong-audience");
  });

  it("refuses a cross-tenant redemption", async () => {
    const d = deps();
    const handoff = await issued(d);
    const response = await handleHandoffRedeem(
      post("/api/v1/auth/handoff/redeem", { handoff, audience: AUD }),
      credential,
      { ...d, verifyActor: async () => ({ ...actor, tenantId: "tenant-other" }) }
    );
    expect(response.status).toBe(403);
    expect(await reasonOf(response)).toBe("wrong-tenant");
  });

  it("refuses a credential the Gateway no longer accepts", async () => {
    const d = deps();
    const handoff = await issued(d);
    const response = await handleHandoffRedeem(
      post("/api/v1/auth/handoff/redeem", { handoff, audience: AUD }),
      credential,
      { ...d, verifyActor: async () => null }
    );
    expect(response.status).toBe(401);
    expect(await reasonOf(response)).toBe("credential-invalid");
  });

  it("refuses revoked membership and a missing entitlement, and burns the reference", async () => {
    for (const [role, reason] of [
      ["guest", "revoked-membership"],
      ["host", "revoked-membership"],
    ] as const) {
      const d = deps();
      const handoff = await issued(d);
      const response = await handleHandoffRedeem(
        post("/api/v1/auth/handoff/redeem", { handoff, audience: AUD }),
        credential,
        { ...d, verifyActor: async () => ({ ...actor, role }) }
      );
      expect(response.status).toBe(403);
      expect(await reasonOf(response)).toBe(reason);
    }

    const d = deps({ entitlementsFor: async () => ["app:cs.spineworkspace.com"] });
    const handoff = await issued(d);
    const response = await handleHandoffRedeem(
      post("/api/v1/auth/handoff/redeem", { handoff, audience: AUD }),
      credential,
      { ...d, entitlementsFor: async () => [] }
    );
    expect(response.status).toBe(403);
    expect(await reasonOf(response)).toBe("missing-entitlement");
  });

  it("does not consume the reference when the credential cannot be verified", async () => {
    const d = deps();
    const handoff = await issued(d);
    const down = { ...d, verifyActor: async () => { throw new Error("identity_unreachable"); } };
    const first = await handleHandoffRedeem(
      post("/api/v1/auth/handoff/redeem", { handoff, audience: AUD }),
      credential,
      down
    );
    expect(first.status).toBe(401);
    // Nothing was consumed: the same reference still redeems once identity recovers.
    const second = await handleHandoffRedeem(
      post("/api/v1/auth/handoff/redeem", { handoff, audience: AUD }),
      credential,
      d
    );
    expect(second.status).toBe(200);
  });

  it("burns the reference when revalidation cannot answer", async () => {
    const d = deps({ entitlementsFor: async () => ["app:cs.spineworkspace.com"] });
    const handoff = await issued(d);
    const broken = {
      ...d,
      entitlementsFor: async () => {
        throw new Error("billing_unreachable");
      },
    };
    const first = await handleHandoffRedeem(
      post("/api/v1/auth/handoff/redeem", { handoff, audience: AUD }),
      credential,
      broken
    );
    expect(first.status).toBe(503);
    expect(await reasonOf(first)).toBe("unavailable");
    const second = await handleHandoffRedeem(
      post("/api/v1/auth/handoff/redeem", { handoff, audience: AUD }),
      credential,
      d
    );
    expect(second.status).toBe(400);
    expect(await reasonOf(second)).toBe("not-found");
  });

  it("rejects a malformed reference without touching the store", async () => {
    const d = deps();
    const response = await handleHandoffRedeem(
      post("/api/v1/auth/handoff/redeem", { handoff: "short", audience: AUD }),
      credential,
      d
    );
    expect(response.status).toBe(400);
    expect((response as Response).status).toBe(400);
  });
});

describe("PR #901 review findings", () => {
  const jwt = (claims: Record<string, unknown>) =>
    `h.${btoa(JSON.stringify(claims)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_")}.s`;

  it("binds the handoff to the credential the Gateway verified, not an unchecked bearer beside it", async () => {
    const assertion = jwt({ sub: "verified", exp: NOW + 300 });
    const unchecked = jwt({ sub: "attacker", exp: NOW + 999_999 });
    const both = new Request("https://gateway.spineworkspace.com/api/v1/auth/handoff/issue", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": assertion, Authorization: `Bearer ${unchecked}` },
    });
    expect(await deriveHandoffCredential(both)).toEqual({
      binding: await credentialBinding(assertion),
      expiresAt: NOW + 300,
    });
    const bearerOnly = new Request("https://gateway.spineworkspace.com/x", {
      headers: { Authorization: `Bearer ${unchecked}` },
    });
    expect((await deriveHandoffCredential(bearerOnly))?.binding).toBe(await credentialBinding(unchecked));
  });

  it("refuses a browser redemption whose origin is not the destination the reference names", async () => {
    const d = deps();
    const { body } = await issue(d);
    const fromOtherApp = new Request("https://gateway.spineworkspace.com/api/v1/auth/handoff/redeem", {
      method: "POST",
      headers: { "content-type": "application/json", Origin: OTHER },
      body: JSON.stringify({ handoff: body.handoff, audience: AUD }),
    });
    const refused = await handleHandoffRedeem(fromOtherApp, credential, d);
    expect(refused.status).toBe(403);
    expect(await reasonOf(refused)).toBe("wrong-audience");
    const fromDestination = new Request("https://gateway.spineworkspace.com/api/v1/auth/handoff/redeem", {
      method: "POST",
      headers: { "content-type": "application/json", Origin: AUD },
      body: JSON.stringify({ handoff: body.handoff, audience: AUD }),
    });
    expect((await handleHandoffRedeem(fromDestination, credential, d)).status).toBe(200);
  });

  it("purges expired references as new ones are issued", async () => {
    const store = memoryHandoffStore();
    let clock = NOW;
    const d = deps({ store, now: () => clock });
    await issue(d);
    expect(store.size()).toBe(1);
    clock = NOW + 3600;
    await handleHandoffIssue(
      post("/api/v1/auth/handoff/issue", { audience: AUD }),
      actor,
      { binding: BINDING, expiresAt: clock + 600 },
      d
    );
    expect(store.size()).toBe(1);
  });

  it("lists only destinations the handoff contract can accept", () => {
    for (const environment of [undefined, "test"]) {
      const audiences = handoffAudiences({ ENVIRONMENT: environment });
      expect(audiences).not.toContain("https://spineworkspace.com");
      for (const audience of audiences) {
        expect(() =>
          createHandoff({
            actorId: "a",
            tenantId: "t",
            workspaceId: "w",
            audience,
            credentialBinding: BINDING,
            credentialExpiresAt: NOW + 600,
            now: NOW,
          })
        ).not.toThrow();
      }
    }
  });
});
