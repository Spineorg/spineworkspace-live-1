import { describe, expect, it } from "vitest";

import {
  ConnectConnectionSchema,
  countIngestibleScopes,
  deriveConnectionFacts,
  isIngestibleScope,
  type FactInputs,
} from "./marketplace";

function inputs(overrides: Partial<FactInputs> = {}): FactInputs {
  return {
    authorizationStatus: "active",
    health: "healthy",
    revokedAt: null,
    authorityConfirmedAt: "2026-11-05T08:00:00.000Z",
    grantedScopes: ["crm.objects.contacts.read"],
    enabledCapabilityRouteCount: 1,
    declaredCapabilityRouteCount: 1,
    capabilityResolution: {
      verifiedAt: "2026-11-05T08:30:00.000Z",
      source: "capability-fabric.resolution",
    },
    ingestibleScopeCount: 1,
    persistenceReadback: null,
    ...overrides,
  };
}

describe("deriveConnectionFacts", () => {
  it("keeps the four facts independent", () => {
    const facts = deriveConnectionFacts(inputs());
    expect(facts.connected.state).toBe("yes");
    expect(facts.executable.state).toBe("yes");
    expect(facts.ingestible.state).toBe("yes");
    // Persistence is never inferred from a successful connect.
    expect(facts.persistent.state).toBe("unknown");
  });

  it("reports connected but not executable when no capability route exists", () => {
    const facts = deriveConnectionFacts(
      inputs({
        enabledCapabilityRouteCount: 0,
        declaredCapabilityRouteCount: 0,
        capabilityResolution: null,
      })
    );
    expect(facts.connected.state).toBe("yes");
    expect(facts.executable.state).toBe("no");
    expect(facts.executable.reason).toContain("installation is not execution authority");
  });

  it("treats declared but unresolved capabilities as hints, not execution authority", () => {
    const facts = deriveConnectionFacts(
      inputs({ enabledCapabilityRouteCount: 0, capabilityResolution: null })
    );
    expect(facts.connected.state).toBe("yes");
    expect(facts.executable.state).toBe("unknown");
    expect(facts.executable.reason).toContain("hints, not execution authority");
  });

  it("never reports enabled routes as executable without Capability Fabric attestation", () => {
    const facts = deriveConnectionFacts(inputs({ capabilityResolution: null }));
    expect(facts.executable.state).toBe("unknown");
  });

  it("does not treat a pending reference as connected", () => {
    const facts = deriveConnectionFacts(
      inputs({ authorizationStatus: "pending", authorityConfirmedAt: null })
    );
    expect(facts.connected.state).toBe("unknown");
    expect(facts.connected.reason).toContain("has not confirmed");
    expect(facts.executable.state).toBe("unknown");
    expect(facts.ingestible.state).toBe("unknown");
  });

  it("does not treat an active status without authority confirmation as connected", () => {
    const facts = deriveConnectionFacts(inputs({ authorityConfirmedAt: null }));
    expect(facts.connected.state).toBe("unknown");
  });

  it("reports connected but not ingestible when no granted scope permits reading", () => {
    const facts = deriveConnectionFacts(
      inputs({ grantedScopes: ["crm.objects.deals.write"], ingestibleScopeCount: 0 })
    );
    expect(facts.connected.state).toBe("yes");
    expect(facts.ingestible.state).toBe("no");
  });

  it("reports executable and ingestible as unknown without a live authorization", () => {
    const facts = deriveConnectionFacts(
      inputs({ authorizationStatus: "revoked", revokedAt: "2026-11-05T00:00:00.000Z" })
    );
    expect(facts.connected.state).toBe("no");
    expect(facts.executable.state).toBe("unknown");
    expect(facts.ingestible.state).toBe("unknown");
  });

  it("treats an expired authorization as not connected", () => {
    const facts = deriveConnectionFacts(inputs({ authorizationStatus: "expired" }));
    expect(facts.connected.state).toBe("no");
    expect(facts.connected.reason).toContain("expired");
  });

  it("treats a degraded authorization as unknown, not connected", () => {
    const facts = deriveConnectionFacts(inputs({ authorizationStatus: "degraded" }));
    expect(facts.connected.state).toBe("unknown");
  });

  it("only reports persistent from an independent readback", () => {
    const verified = deriveConnectionFacts(
      inputs({
        persistenceReadback: {
          verifiedAt: "2026-11-05T09:00:00.000Z",
          recordCount: 12,
          source: "spine-store.readback",
        },
      })
    );
    expect(verified.persistent.state).toBe("yes");
    expect(verified.persistent.evidence?.source).toBe("spine-store.readback");

    const empty = deriveConnectionFacts(
      inputs({
        persistenceReadback: {
          verifiedAt: "2026-11-05T09:00:00.000Z",
          recordCount: 0,
          source: "spine-store.readback",
        },
      })
    );
    expect(empty.persistent.state).toBe("no");

    const unverified = deriveConnectionFacts(
      inputs({
        persistenceReadback: { verifiedAt: null, recordCount: null, source: "spine-store.readback" },
      })
    );
    expect(unverified.persistent.state).toBe("unknown");
  });

  it("always supplies a reason for every fact", () => {
    const facts = deriveConnectionFacts(inputs());
    for (const fact of Object.values(facts)) {
      expect(fact.reason.length).toBeGreaterThan(0);
    }
  });
});

describe("scope classification", () => {
  it("recognises read-shaped scopes as ingestible", () => {
    expect(isIngestibleScope("crm.objects.contacts.read")).toBe(true);
    expect(isIngestibleScope("read:users")).toBe(true);
    expect(isIngestibleScope("files.export")).toBe(true);
    expect(isIngestibleScope("channels.list")).toBe(true);
  });

  it("does not treat write-shaped or unknown scopes as ingestible", () => {
    expect(isIngestibleScope("crm.objects.deals.write")).toBe(false);
    expect(isIngestibleScope("admin")).toBe(false);
    expect(isIngestibleScope("")).toBe(false);
  });

  it("counts only ingestible scopes", () => {
    expect(
      countIngestibleScopes([
        "crm.objects.contacts.read",
        "crm.objects.deals.write",
        "tickets.read",
      ])
    ).toBe(2);
  });
});

describe("ConnectConnectionSchema", () => {
  it("defaults to a managed connector with no capability routes", () => {
    const parsed = ConnectConnectionSchema.parse({
      provider: "hubspot",
      displayName: "HubSpot",
      workspaceId: "ws-1",
      transport: "native_oauth",
    });
    expect(parsed.kind).toBe("managed");
    expect(parsed.declaredCapabilities).toEqual([]);
    expect(parsed.requestedScopes).toEqual([]);
    expect(parsed.custody).toBe("unspecified");
    expect(parsed.provenance.source).toBe("marketplace");
  });

  it("accepts an own connector", () => {
    const parsed = ConnectConnectionSchema.parse({
      provider: "internal-crm",
      kind: "own",
      displayName: "Internal CRM",
      workspaceId: "ws-1",
      transport: "mcp",
    });
    expect(parsed.kind).toBe("own");
  });

  it("rejects any attempt to assert access, consumers, or a credential", () => {
    const base = {
      provider: "hubspot",
      displayName: "HubSpot",
      workspaceId: "ws-1",
      transport: "native_oauth",
    };
    for (const extra of [
      { grantedScopes: ["crm.objects.contacts.read"] },
      { authorizedConsumers: [{ kind: "host", ref: "web", label: "Web" }] },
      { capabilities: [{ capabilityId: "a", operation: "b", riskClass: "read", enabled: true }] },
      { credentialRef: "vault://secret/1" },
      { accessToken: "ya29.token" },
    ]) {
      expect(ConnectConnectionSchema.safeParse({ ...base, ...extra }).success).toBe(false);
    }
  });

  it("rejects an unknown transport", () => {
    const result = ConnectConnectionSchema.safeParse({
      provider: "hubspot",
      displayName: "HubSpot",
      workspaceId: "ws-1",
      transport: "carrier-pigeon",
    });
    expect(result.success).toBe(false);
  });
});
