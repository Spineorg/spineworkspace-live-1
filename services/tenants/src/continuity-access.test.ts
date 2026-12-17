import { describe, expect, it } from "vitest";
import type { ContinuityAccessRequest, EffectiveActor } from "@spineworkspace/types";
import { continuityConsentScope, decideContinuityAccess } from "./continuity-access";
import { effectiveConsentScopes, isConsentEffective } from "./consent";

const TENANT = "tenant-a";

function actor(overrides: Partial<EffectiveActor> = {}): EffectiveActor {
  return {
    principalId: "user-a",
    tenantId: TENANT,
    membershipId: "mem-1",
    role: "member",
    email: "user-a@example.com",
    policyVersion: "policy-test",
    credentialExpiresAt: null,
    credentialKind: "session",
    memberships: [],
    ...overrides,
  } as EffectiveActor;
}

function request(overrides: Partial<ContinuityAccessRequest>): ContinuityAccessRequest {
  return {
    scope: "org",
    operation: "read",
    recordTenantId: TENANT,
    ...overrides,
  } as ContinuityAccessRequest;
}

describe("continuity scope decisions", () => {
  it("allows an org read by a member of the record's tenant", () => {
    expect(decideContinuityAccess(actor(), request({})).outcome).toBe("allowed");
  });

  it("blocks any scope when the record belongs to another tenant", () => {
    for (const scope of ["org", "human", "ai"] as const) {
      const decision = decideContinuityAccess(
        actor(),
        request({ scope, recordTenantId: "tenant-b", subjectPrincipalId: "user-a", agentId: "agent-1" })
      );
      expect(decision.outcome).toBe("blocked");
    }
  });

  it("fails closed when the record carries no tenant id", () => {
    const decision = decideContinuityAccess(actor(), request({ recordTenantId: "" }));
    expect(decision.outcome).toBe("indeterminate");
  });

  it("fails closed on an unknown scope or operation", () => {
    expect(
      decideContinuityAccess(actor(), request({ scope: "everyone" as never })).outcome
    ).toBe("indeterminate");
    expect(
      decideContinuityAccess(actor(), request({ operation: "delete" as never })).outcome
    ).toBe("indeterminate");
  });

  it("does not decide an org write from membership alone", () => {
    expect(decideContinuityAccess(actor(), request({ operation: "write" })).outcome).toBe(
      "indeterminate"
    );
  });

  it("does not decide org access narrowed by a workspace it cannot resolve", () => {
    expect(decideContinuityAccess(actor(), request({ workspaceId: "ws-1" })).outcome).toBe(
      "indeterminate"
    );
  });

  describe("human continuity is private by default", () => {
    it("allows the owner while signed in", () => {
      const decision = decideContinuityAccess(
        actor(),
        request({ scope: "human", subjectPrincipalId: "user-a" })
      );
      expect(decision.outcome).toBe("allowed");
    });

    it("blocks another member of the same tenant, whatever their role", () => {
      const decision = decideContinuityAccess(
        actor({ role: "owner" }),
        request({ scope: "human", subjectPrincipalId: "user-b" })
      );
      expect(decision.outcome).toBe("blocked");
    });

    it("requires approval when a host acts for the owner without a consent grant", () => {
      const decision = decideContinuityAccess(
        actor({ credentialKind: "gateway_assertion" }),
        request({ scope: "human", subjectPrincipalId: "user-a" })
      );
      expect(decision.outcome).toBe("approval_required");
    });

    it("allows a host acting for the owner under an effective consent grant", () => {
      const decision = decideContinuityAccess(
        actor({ credentialKind: "gateway_assertion" }),
        request({ scope: "human", subjectPrincipalId: "user-a" }),
        new Set([continuityConsentScope("human")])
      );
      expect(decision.outcome).toBe("allowed");
    });

    it("fails closed when the owning principal is not named", () => {
      expect(decideContinuityAccess(actor(), request({ scope: "human" })).outcome).toBe(
        "indeterminate"
      );
    });
  });

  describe("AI continuity is not canonical truth by default", () => {
    it("blocks a signed-in person, even an owner", () => {
      const decision = decideContinuityAccess(
        actor({ role: "owner" }),
        request({ scope: "ai", agentId: "agent-1" })
      );
      expect(decision.outcome).toBe("blocked");
    });

    it("requires approval for a host with no consent grant for that agent", () => {
      const decision = decideContinuityAccess(
        actor({ credentialKind: "gateway_assertion" }),
        request({ scope: "ai", agentId: "agent-1" })
      );
      expect(decision.outcome).toBe("approval_required");
    });

    it("does not let a grant for one agent open another agent's continuity", () => {
      const decision = decideContinuityAccess(
        actor({ credentialKind: "gateway_assertion" }),
        request({ scope: "ai", agentId: "agent-2" }),
        new Set([continuityConsentScope("ai", "agent-1")])
      );
      expect(decision.outcome).toBe("approval_required");
    });

    it("allows an agent or host holding a grant for that agent", () => {
      const decision = decideContinuityAccess(
        actor({ credentialKind: "gateway_assertion" }),
        request({ scope: "ai", agentId: "agent-1" }),
        new Set([continuityConsentScope("ai", "agent-1")])
      );
      expect(decision.outcome).toBe("allowed");
    });

    it("fails closed when the agent or run is not named", () => {
      expect(
        decideContinuityAccess(
          actor({ credentialKind: "gateway_assertion" }),
          request({ scope: "ai" })
        ).outcome
      ).toBe("indeterminate");
    });
  });

  describe("promotion is never implicit", () => {
    it("requires approval bound to the exact capability, target and policy version", () => {
      const decision = decideContinuityAccess(
        actor(),
        request({ scope: "human", operation: "promote", subjectPrincipalId: "user-a" })
      );
      expect(decision.outcome).toBe("approval_required");
      expect(decision.approvalBinding?.capability).toBe("continuity.promote");
      expect(decision.approvalBinding?.boundTo).toEqual(
        expect.arrayContaining(["target", "payload", "evidence", "user", "delegation_chain", "policy_version", "run"])
      );
    });

    it("does not offer an approval path across tenants", () => {
      const decision = decideContinuityAccess(
        actor(),
        request({ scope: "human", operation: "promote", subjectPrincipalId: "user-a", recordTenantId: "tenant-b" })
      );
      expect(decision.outcome).toBe("blocked");
      expect(decision.approvalBinding).toBeUndefined();
    });
  });
});

describe("effective consent", () => {
  const now = new Date("2026-11-05T12:00:00Z");
  const grant = {
    client_id: "host-1",
    scopes_json: JSON.stringify(["continuity:human"]),
    decision: "granted",
    expires_at: null,
    revoked_at: null,
  };

  it("counts an unexpired, unrevoked grant", () => {
    expect(isConsentEffective(grant, now)).toBe(true);
  });

  it("does not count a revoked grant", () => {
    expect(isConsentEffective({ ...grant, revoked_at: "2026-11-05T11:00:00Z" }, now)).toBe(false);
  });

  it("does not count an expired grant", () => {
    expect(isConsentEffective({ ...grant, expires_at: "2026-11-05T11:59:59Z" }, now)).toBe(false);
  });

  it("treats an unparseable expiry as expired", () => {
    expect(isConsentEffective({ ...grant, expires_at: "soon" }, now)).toBe(false);
  });

  it("does not count a denial", () => {
    expect(isConsentEffective({ ...grant, decision: "denied" }, now)).toBe(false);
  });

  it("lets a later revocation override an earlier grant for the same client", () => {
    const rows = [
      { ...grant, decision: "revoked", revoked_at: "2026-11-05T11:00:00Z" },
      grant,
    ];
    expect(effectiveConsentScopes(rows, now).size).toBe(0);
  });

  it("keeps grants for different clients independent", () => {
    const rows = [
      { ...grant, client_id: "host-2", scopes_json: JSON.stringify(["continuity:ai:agent-1"]) },
      { ...grant, decision: "revoked", revoked_at: "2026-11-05T11:00:00Z" },
    ];
    const scopes = effectiveConsentScopes(rows, now);
    expect(scopes.has("continuity:ai:agent-1")).toBe(true);
    expect(scopes.has("continuity:human")).toBe(false);
  });
});
