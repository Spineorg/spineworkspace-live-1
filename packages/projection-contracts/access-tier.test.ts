import { describe, expect, it } from "vitest";
import {
  ACCESS_GRANT_SCOPES as S,
  GRANT_ISSUER,
  GRANT_STORE,
  classifyEpisodeTier,
  evaluateEpisodeAccess,
  evaluateStoreAccess,
  grantFromConsentRow,
  resolveStoreTier,
  type AccessGrant,
  type AccessPrincipal,
  type StoreAccessTarget,
  type StoreResourceKind,
} from "./access-tier";

const NOW = new Date("2026-11-05T12:00:00Z");
const FUTURE = "2026-12-01T00:00:00Z";

function grant(scopes: string[], extra: Partial<AccessGrant> = {}): AccessGrant {
  return {
    id: "g1",
    tenantId: "t1",
    scopes,
    expiresAt: FUTURE,
    revokedAt: null,
    store: GRANT_STORE,
    issuer: GRANT_ISSUER,
    ...extra,
  };
}

function principal(
  kind: AccessPrincipal["kind"],
  scopes: string[],
  extra: Partial<AccessPrincipal> = {}
): AccessPrincipal {
  return { kind, id: `${kind}-1`, tenantId: "t1", grant: grant(scopes), ...extra };
}

function target(overrides: Partial<StoreAccessTarget> = {}): StoreAccessTarget {
  return {
    tenantId: "t1",
    resource: "capture",
    operation: "read",
    scope: "organizational",
    ...overrides,
  };
}

describe("operational tier — open to agents and the external world", () => {
  it("lets an agent read and write with a grant", () => {
    const agent = principal("agent", [S.operationalRead, S.operationalWrite]);
    expect(evaluateStoreAccess(agent, target(), NOW).route).toBe("direct");
    expect(evaluateStoreAccess(agent, target({ operation: "write" }), NOW).allowed).toBe(true);
  });

  it("lets an external caller read redacted and write inbound capture only", () => {
    const ext = principal("external", [S.operationalRead, S.operationalWrite]);
    const read = evaluateStoreAccess(ext, target(), NOW);
    expect(read.allowed).toBe(true);
    expect(read.redaction).toBe("redacted");
    expect(evaluateStoreAccess(ext, target({ operation: "write", resource: "capture" }), NOW).allowed).toBe(true);
    expect(
      evaluateStoreAccess(ext, target({ operation: "write", resource: "entity_cache" }), NOW).code
    ).toBe("EXTERNAL_WRITE_NOT_PERMITTED");
    expect(
      evaluateStoreAccess(ext, target({ operation: "write", resource: "working_state" }), NOW).code
    ).toBe("EXTERNAL_WRITE_NOT_PERMITTED");
  });

  it("is never anonymous: no grant, expired grant, wrong scope, wrong tenant", () => {
    expect(evaluateStoreAccess({ ...principal("agent", []), grant: null }, target(), NOW).code).toBe("GRANT_REQUIRED");
    const expired = principal("agent", [S.operationalRead], {
      grant: grant([S.operationalRead], { expiresAt: "2026-01-01T00:00:00Z" }),
    });
    expect(evaluateStoreAccess(expired, target(), NOW).code).toBe("GRANT_EXPIRED");
    expect(evaluateStoreAccess(principal("agent", [S.operationalRead]), target({ operation: "write" }), NOW).code).toBe(
      "GRANT_SCOPE_MISMATCH"
    );
    expect(evaluateStoreAccess(principal("agent", [S.operationalRead]), target({ tenantId: "t2" }), NOW).code).toBe(
      "TENANT_MISMATCH"
    );
  });

  it("denies browsers, models and unknown principals a direct connection", () => {
    for (const kind of ["browser", "model", "unknown"] as const) {
      expect(evaluateStoreAccess(principal(kind, [S.operationalRead]), target(), NOW).code).toBe(
        "PRINCIPAL_NOT_PERMITTED"
      );
    }
  });

  it("keeps human scope private to its owner, and ai scope to its agent", () => {
    const human = principal("human", [S.operationalRead], { id: "u1" });
    expect(evaluateStoreAccess(human, target({ scope: "human", ownerId: "u1" }), NOW).allowed).toBe(true);
    expect(evaluateStoreAccess(human, target({ scope: "human", ownerId: "u2" }), NOW).code).toBe("SCOPE_NOT_OWNED");
    const service = principal("service", [S.operationalRead]);
    expect(evaluateStoreAccess(service, target({ scope: "human", ownerId: "u1" }), NOW).code).toBe("SCOPE_NOT_OWNED");
    const agentForU1 = principal("agent", [S.operationalRead], { onBehalfOf: "u1" });
    expect(evaluateStoreAccess(agentForU1, target({ scope: "human", ownerId: "u1" }), NOW).allowed).toBe(true);
    const agent = principal("agent", [S.operationalRead], { id: "a1" });
    expect(evaluateStoreAccess(agent, target({ scope: "ai", ownerId: "a1" }), NOW).allowed).toBe(true);
    expect(evaluateStoreAccess(agent, target({ scope: "ai", ownerId: "a2" }), NOW).code).toBe("SCOPE_NOT_OWNED");
    expect(
      evaluateStoreAccess(principal("external", [S.operationalRead]), target({ scope: "ai", ownerId: "a1" }), NOW).allowed
    ).toBe(false);
  });

  it("limits deletion to a service", () => {
    expect(
      evaluateStoreAccess(principal("agent", [S.operationalDelete]), target({ operation: "delete" }), NOW).code
    ).toBe("PRINCIPAL_NOT_PERMITTED");
    expect(
      evaluateStoreAccess(principal("service", [S.operationalDelete]), target({ operation: "delete" }), NOW).allowed
    ).toBe(true);
  });
});

describe("gap 1-3 — grants and identities fail closed", () => {
  it("denies a grant that has no expiry (gap 1)", () => {
    const noExpiry = principal("agent", [S.operationalRead], {
      grant: { ...grant([S.operationalRead]), expiresAt: undefined as unknown as string },
    });
    expect(evaluateStoreAccess(noExpiry, target(), NOW).code).toBe("GRANT_INVALID");
    const nullExpiry = principal("agent", [S.operationalRead], {
      grant: { ...grant([S.operationalRead]), expiresAt: null as unknown as string },
    });
    expect(evaluateStoreAccess(nullExpiry, target(), NOW).code).toBe("GRANT_INVALID");
  });

  it("denies an unparseable expiry and an unparseable clock (gap 2)", () => {
    const garbage = principal("agent", [S.operationalRead], { grant: grant([S.operationalRead], { expiresAt: "garbage" }) });
    expect(evaluateStoreAccess(garbage, target(), NOW).code).toBe("GRANT_INVALID");
    expect(evaluateStoreAccess(principal("agent", [S.operationalRead]), target(), new Date("nope")).code).toBe(
      "GRANT_INVALID"
    );
  });

  it("denies empty ids and empty tenants that would otherwise match each other (gap 3)", () => {
    const emptyTenants = { ...principal("agent", [S.operationalRead]), tenantId: "", grant: grant([S.operationalRead], { tenantId: "" }) };
    expect(evaluateStoreAccess(emptyTenants, target({ tenantId: "" }), NOW).code).toBe("IDENTITY_REQUIRED");
    expect(evaluateStoreAccess({ ...principal("agent", [S.operationalRead]), id: "  " }, target(), NOW).code).toBe(
      "IDENTITY_REQUIRED"
    );
    const emptyGrantId = principal("agent", [S.operationalRead], { grant: grant([S.operationalRead], { id: "" }) });
    expect(evaluateStoreAccess(emptyGrantId, target(), NOW).code).toBe("GRANT_INVALID");
    const emptyGrantTenant = principal("agent", [S.operationalRead], { grant: grant([S.operationalRead], { tenantId: "" }) });
    expect(evaluateStoreAccess(emptyGrantTenant, target(), NOW).code).toBe("GRANT_INVALID");
    expect(
      evaluateStoreAccess(principal("human", [S.operationalRead], { id: "u1" }), target({ scope: "human", ownerId: "" }), NOW).code
    ).toBe("SCOPE_NOT_OWNED");
  });

  it("denies a revoked grant", () => {
    const revoked = principal("agent", [S.operationalRead], {
      grant: grant([S.operationalRead], { revokedAt: "2026-11-01T00:00:00Z" }),
    });
    expect(evaluateStoreAccess(revoked, target(), NOW).code).toBe("GRANT_REVOKED");
  });
});

describe("gap 4 — the tier is derived from the resource, never asserted", () => {
  it("makes canonical_entity and audit_record fortress whatever the caller sends", () => {
    const agent = principal("agent", [S.operationalRead, S.operationalWrite]);
    for (const resource of ["canonical_entity", "audit_record"] as const) {
      const forged = { ...target({ resource, operation: "write" }), tier: "operational" } as StoreAccessTarget;
      const d = evaluateStoreAccess(agent, forged, NOW);
      expect(d.tier).toBe("fortress");
      expect(d.allowed).toBe(false);
      expect(d.code).toBe("FORTRESS_DIRECT_ACCESS");
      expect(d.redirect).toBe("operational_candidate");
    }
  });

  it("resolves every working resource to operational", () => {
    for (const r of ["capture", "candidate", "signal", "entity_cache", "working_state"] as StoreResourceKind[]) {
      expect(resolveStoreTier(r, "organizational")).toBe("operational");
    }
  });

  it("denies a resource kind it does not know", () => {
    const d = evaluateStoreAccess(
      principal("service", [S.canonicalWrite, S.operationalWrite]),
      target({ resource: "made_up" as StoreResourceKind, operation: "write" }),
      NOW
    );
    expect(d).toMatchObject({ allowed: false, code: "RESOURCE_UNKNOWN", tier: null });
  });

  it("denies an operation it does not know", () => {
    const d = evaluateStoreAccess(
      principal("service", [S.operationalWrite]),
      target({ operation: "upsert" as never }),
      NOW
    );
    expect(d.code).toBe("OPERATION_UNKNOWN");
  });
});

describe("gap 5 — host identity is audit metadata, not a principal", () => {
  it("lets an agent through a host adapter and records the host in the audit", () => {
    const viaHost = principal("agent", [S.operationalRead], {
      id: "agent-7",
      onBehalfOf: "u1",
      host: { kind: "host-mcp", id: "claude-desktop" },
    });
    const d = evaluateStoreAccess(viaHost, target(), NOW);
    expect(d.allowed).toBe(true);
    expect(d.audit).toMatchObject({
      principalKind: "agent",
      principalId: "agent-7",
      onBehalfOf: "u1",
      host: { kind: "host-mcp", id: "claude-desktop" },
      grantId: "g1",
    });
  });

  it("resolves a host call to the human on whose behalf it acts", () => {
    const viaHost = principal("human", [S.operationalRead], { id: "u1", host: { kind: "host-mcp", id: "cursor" } });
    expect(evaluateStoreAccess(viaHost, target({ scope: "human", ownerId: "u1" }), NOW).allowed).toBe(true);
  });

  it("does not let a host identity widen access", () => {
    const viaHost = principal("agent", [S.operationalRead], { host: { kind: "host-mcp", id: "claude-desktop" } });
    expect(evaluateStoreAccess(viaHost, target({ resource: "canonical_entity", operation: "write" }), NOW).allowed).toBe(false);
  });
});

describe("gap 6 — working_state", () => {
  it("is operational and respects human and ai scope", () => {
    const human = principal("human", [S.operationalRead, S.operationalWrite], { id: "u1" });
    const personal = target({ resource: "working_state", scope: "human", ownerId: "u1", operation: "write" });
    expect(evaluateStoreAccess(human, personal, NOW)).toMatchObject({ allowed: true, tier: "operational" });
    expect(
      evaluateStoreAccess(principal("human", [S.operationalWrite], { id: "u2" }), personal, NOW).code
    ).toBe("SCOPE_NOT_OWNED");
    const agent = principal("agent", [S.operationalWrite], { id: "a1" });
    expect(
      evaluateStoreAccess(agent, target({ resource: "working_state", scope: "ai", ownerId: "a1", operation: "write" }), NOW)
        .allowed
    ).toBe(true);
  });
});

describe("gap 7 — supersede and revoke are not delete", () => {
  it("lets an agent supersede an operational record with the write grant", () => {
    const agent = principal("agent", [S.operationalWrite]);
    expect(evaluateStoreAccess(agent, target({ operation: "supersede", resource: "working_state" }), NOW).allowed).toBe(true);
    expect(evaluateStoreAccess(agent, target({ operation: "revoke", resource: "candidate" }), NOW).allowed).toBe(true);
    expect(evaluateStoreAccess(agent, target({ operation: "delete" }), NOW).code).toBe("PRINCIPAL_NOT_PERMITTED");
  });

  it("limits an external caller to superseding inbound resources and never revoking", () => {
    const ext = principal("external", [S.operationalWrite]);
    expect(evaluateStoreAccess(ext, target({ operation: "supersede", resource: "capture" }), NOW).allowed).toBe(true);
    expect(evaluateStoreAccess(ext, target({ operation: "supersede", resource: "entity_cache" }), NOW).code).toBe(
      "EXTERNAL_WRITE_NOT_PERMITTED"
    );
    expect(evaluateStoreAccess(ext, target({ operation: "revoke", resource: "capture" }), NOW).code).toBe(
      "EXTERNAL_WRITE_NOT_PERMITTED"
    );
  });

  it("treats a fortress supersede or revoke as a service-only promotion-queue write", () => {
    const fortress = (operation: "supersede" | "revoke") => target({ resource: "canonical_entity", operation });
    for (const op of ["supersede", "revoke"] as const) {
      const svc = evaluateStoreAccess(principal("service", [S.canonicalWrite]), fortress(op), NOW);
      expect(svc).toMatchObject({ allowed: true, route: "promotion_queue" });
      const agent = evaluateStoreAccess(principal("agent", [S.canonicalWrite, S.operationalWrite]), fortress(op), NOW);
      expect(agent).toMatchObject({ allowed: false, code: "FORTRESS_DIRECT_ACCESS", redirect: "operational_candidate" });
    }
  });
});

describe("gap 8 — grants come from spine_consent_grants", () => {
  const row = {
    grant_id: "grant-9",
    scopes_jsonb: [S.operationalRead],
    expires_at: FUTURE,
    revoked_at: null,
  };

  it("maps a consent row to a grant that the decision accepts", () => {
    const g = grantFromConsentRow(row, "t1");
    expect(g).toMatchObject({ id: "grant-9", tenantId: "t1", store: GRANT_STORE, issuer: GRANT_ISSUER });
    expect(evaluateStoreAccess({ kind: "agent", id: "a1", tenantId: "t1", grant: g }, target(), NOW).allowed).toBe(true);
  });

  it("rejects rows that cannot be trusted", () => {
    expect(grantFromConsentRow({ ...row, expires_at: null }, "t1")).toBeNull();
    expect(grantFromConsentRow({ ...row, expires_at: "garbage" }, "t1")).toBeNull();
    expect(grantFromConsentRow({ ...row, grant_id: "" }, "t1")).toBeNull();
    expect(grantFromConsentRow({ ...row, scopes_jsonb: { a: 1 } }, "t1")).toBeNull();
    expect(grantFromConsentRow({ ...row, scopes_jsonb: [1, 2] }, "t1")).toBeNull();
    expect(grantFromConsentRow(row, "  ")).toBeNull();
  });

  it("carries revocation, even when revoked_at is unparseable", () => {
    const g = grantFromConsentRow({ ...row, revoked_at: "garbage" }, "t1");
    expect(g?.revokedAt).not.toBeNull();
    expect(evaluateStoreAccess({ kind: "agent", id: "a1", tenantId: "t1", grant: g }, target(), NOW).code).toBe(
      "GRANT_REVOKED"
    );
  });

  it("denies a grant not issued from the consent store", () => {
    const forged = { ...grant([S.operationalRead]), store: "jwt" as never };
    expect(evaluateStoreAccess({ kind: "agent", id: "a1", tenantId: "t1", grant: forged }, target(), NOW).code).toBe(
      "GRANT_INVALID"
    );
  });
});

describe("fortress tier — access protected", () => {
  const fortress = (o: Partial<StoreAccessTarget> = {}) => target({ resource: "canonical_entity", ...o });

  it("refuses an agent or external write and redirects to an operational candidate", () => {
    for (const kind of ["agent", "external", "human"] as const) {
      const d = evaluateStoreAccess(
        principal(kind, [S.operationalWrite, S.canonicalWrite]),
        fortress({ operation: "write" }),
        NOW
      );
      expect(d.code).toBe("FORTRESS_DIRECT_ACCESS");
      expect(d.redirect).toBe("operational_candidate");
    }
  });

  it("routes a service write through the promotion queue and needs the canonical grant", () => {
    const ok = evaluateStoreAccess(principal("service", [S.canonicalWrite]), fortress({ operation: "write" }), NOW);
    expect(ok.route).toBe("promotion_queue");
    expect(
      evaluateStoreAccess(principal("service", [S.operationalWrite]), fortress({ operation: "write" }), NOW).code
    ).toBe("GRANT_SCOPE_MISMATCH");
  });

  it("serves agents and external callers projections only, redacted for external", () => {
    const agent = evaluateStoreAccess(principal("agent", [S.projectionRead]), fortress(), NOW);
    expect(agent.route).toBe("projection");
    expect(agent.redaction).toBe("policy");
    const ext = evaluateStoreAccess(principal("external", [S.projectionRead]), fortress(), NOW);
    expect(ext.route).toBe("projection");
    expect(ext.redaction).toBe("redacted");
    expect(evaluateStoreAccess(principal("agent", [S.operationalRead]), fortress(), NOW).code).toBe(
      "GRANT_SCOPE_MISMATCH"
    );
  });

  it("lets only a service with the fortress read grant read directly", () => {
    expect(evaluateStoreAccess(principal("service", [S.fortressRead]), fortress(), NOW).route).toBe("direct");
  });

  it("is append-oriented for everyone", () => {
    for (const kind of ["service", "agent"] as const) {
      expect(
        evaluateStoreAccess(principal(kind, [S.operationalDelete, S.canonicalWrite]), fortress({ operation: "delete" }), NOW)
          .code
      ).toBe("FORTRESS_APPEND_ONLY");
    }
  });

  it("never holds human or ai scope", () => {
    expect(
      evaluateStoreAccess(principal("service", [S.canonicalWrite]), fortress({ operation: "write", scope: "ai", ownerId: "a1" }), NOW)
        .code
    ).toBe("SCOPE_NOT_FORTRESS_ELIGIBLE");
  });
});

describe("memory episodes — same technique", () => {
  const base = { tenantId: "t1", scope: "organizational" as const, ownerId: null };

  it("classifies by promotion, not by where the row sits", () => {
    expect(classifyEpisodeTier({ ...base, promotionState: "candidate", promotedAt: null })).toBe("operational");
    expect(classifyEpisodeTier({ ...base, promotionState: "approved", promotedAt: null })).toBe("operational");
    expect(classifyEpisodeTier({ ...base, promotionState: "promoted", promotedAt: "2026-11-01T00:00:00Z" })).toBe("fortress");
    expect(classifyEpisodeTier({ ...base, promotionState: "revoked", promotedAt: "2026-11-01T00:00:00Z" })).toBe("fortress");
    expect(classifyEpisodeTier({ ...base, promotionState: "rejected", promotedAt: null })).toBe("operational");
    expect(classifyEpisodeTier({ ...base, promotionState: "promoted", promotedAt: "" })).toBe("operational");
    expect(
      classifyEpisodeTier({ ...base, scope: "human", ownerId: "u1", promotionState: null, promotedAt: null })
    ).toBe("operational");
  });

  it("lets an agent write an unpromoted episode and an external caller read it redacted", () => {
    const ep = { ...base, promotionState: "candidate" as const, promotedAt: null };
    const w = evaluateEpisodeAccess(principal("agent", [S.operationalWrite]), ep, "write", NOW);
    expect(w).toMatchObject({ allowed: true, tier: "operational" });
    const r = evaluateEpisodeAccess(principal("external", [S.operationalRead]), ep, "read", NOW);
    expect(r).toMatchObject({ allowed: true, redaction: "redacted" });
  });

  it("locks a promoted episode: no agent write, supersede or delete, projection read only", () => {
    const ep = { ...base, promotionState: "promoted" as const, promotedAt: "2026-11-01T00:00:00Z" };
    const agent = principal("agent", [S.operationalWrite, S.operationalRead, S.projectionRead]);
    expect(evaluateEpisodeAccess(agent, ep, "write", NOW)).toMatchObject({
      allowed: false,
      code: "FORTRESS_DIRECT_ACCESS",
      tier: "fortress",
    });
    expect(evaluateEpisodeAccess(agent, ep, "supersede", NOW).code).toBe("FORTRESS_DIRECT_ACCESS");
    expect(evaluateEpisodeAccess(agent, ep, "delete", NOW).code).toBe("FORTRESS_APPEND_ONLY");
    expect(evaluateEpisodeAccess(agent, ep, "read", NOW)).toMatchObject({ allowed: true, route: "projection" });
  });

  it("keeps a human-scope episode private", () => {
    const ep = { tenantId: "t1", scope: "human" as const, ownerId: "u1", promotionState: null, promotedAt: null };
    expect(evaluateEpisodeAccess(principal("human", [S.operationalRead], { id: "u2" }), ep, "read", NOW).code).toBe(
      "SCOPE_NOT_OWNED"
    );
  });
});
