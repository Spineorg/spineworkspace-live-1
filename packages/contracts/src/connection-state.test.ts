import { describe, expect, it } from "vitest";

import type { SpineConnection } from "./connection-registry";
import {
  CONNECTION_LIFECYCLE_STATES,
  READINESS_DIMENSIONS,
  resolveConnectionState,
  type ConnectionEvidence,
  type ConnectionStateInput,
  type ConnectionStateSubject,
} from "./connection-state";

const NOW = "2026-11-25T12:00:00.000Z";
const HOUR = 60 * 60 * 1000;
const ago = (ms: number) => new Date(Date.parse(NOW) - ms).toISOString();
const ahead = (ms: number) => new Date(Date.parse(NOW) + ms).toISOString();

function connection(overrides: Partial<SpineConnection> = {}): SpineConnection {
  return {
    id: "tenant_connection:conn-1",
    source: "tenant_connection",
    tenantId: "tenant-a",
    workspaceId: "workspace-a",
    ownershipMode: "platform_managed",
    subject: "organization",
    broker: "composio",
    providerKey: "hubspot",
    actorId: "actor-1",
    grantedScopes: ["crm.objects.contacts.read"],
    credentialReference: { broker: "composio", reference: "conn-ref" },
    delegationReference: null,
    status: "active",
    verification: "none",
    lastVerifiedAt: null,
    version: 3,
    updatedAt: ago(2 * HOUR),
    ...overrides,
  };
}

const read = (outcome: "succeeded" | "failed" | "running", at: string, ref = "op-1") =>
  ({ outcome, observedAt: at, evidenceRef: ref, source: "connector" }) as const;

function resolve(conn: SpineConnection | null, evidence?: ConnectionEvidence, extra: Partial<ConnectionStateInput> = {}) {
  return resolveConnectionState({ connection: conn, evidence, now: NOW, ...extra });
}

describe("resolveConnectionState: the ten lifecycle states", () => {
  it("not_connected: no connection and no intent", () => {
    expect(resolve(null).lifecycle).toBe("not_connected");
  });

  it("awaiting_authorization: a live authorization intent", () => {
    const r = resolve(null, { pendingAuthorization: { intentRef: "intent-1", createdAt: ago(60_000), expiresAt: ahead(HOUR) } });
    expect(r.lifecycle).toBe("awaiting_authorization");
    expect(r.evidenceRefs).toEqual(["intent-1"]);
  });

  it("verifying: a connectivity probe is running", () => {
    expect(resolve(connection(), { probe: read("running", ago(1000), "probe-1") }).lifecycle).toBe("verifying");
  });

  it("unverified: a binding exists but nothing proves runtime access", () => {
    const r = resolve(connection({ status: "active", verification: "none" }));
    expect(r.lifecycle).toBe("unverified");
    expect(r.reasonCode).toBe("no_runtime_evidence");
  });

  it("connected: a successful authorized live provider operation, without a dedicated probe", () => {
    const r = resolve(connection(), { providerOperation: read("succeeded", ago(HOUR)) });
    expect(r.lifecycle).toBe("connected");
    expect(r.readiness.find((c) => c.dimension === "connection")?.state).toBe("verified");
  });

  it("syncing: verified connection with a running sync", () => {
    const r = resolve(connection(), { providerOperation: read("succeeded", ago(HOUR)), sync: read("running", ago(1000), "sync-1") });
    expect(r.lifecycle).toBe("syncing");
    expect(r.readiness.find((c) => c.dimension === "ingestion")?.state).toBe("running");
  });

  it("active: verified connection and the activation profile's required checks pass", () => {
    const r = resolve(connection(), {
      providerOperation: read("succeeded", ago(HOUR)),
      activation: { profile: "crm-read", requiredSatisfied: true, evidenceRef: "act-1", observedAt: ago(HOUR) },
    });
    expect(r.lifecycle).toBe("active");
  });

  it("degraded: a known connection whose latest operation failed", () => {
    const r = resolve(connection(), { providerOperation: read("failed", ago(HOUR)) });
    expect(r.lifecycle).toBe("degraded");
    expect(r.readiness.find((c) => c.dimension === "connection")?.state).toBe("failed");
  });

  it("reauthorization_required: explicit invalid-authorization evidence", () => {
    const r = resolve(connection(), {
      providerOperation: read("succeeded", ago(HOUR)),
      authorizationInvalid: { reasonCode: "invalid_grant", observedAt: ago(1000), evidenceRef: "auth-err-1", source: "composio" },
    });
    expect(r.lifecycle).toBe("reauthorization_required");
    expect(r.reasonCode).toBe("invalid_grant");
    expect(r.readiness.find((c) => c.dimension === "authorization")?.state).toBe("blocked");
  });

  it("disconnected: revoked or disabled in the registry; every dimension is revoked", () => {
    for (const status of ["revoked", "disabled"] as const) {
      const r = resolve(connection({ status }), { providerOperation: read("succeeded", ago(1000)) });
      expect(r.lifecycle).toBe("disconnected");
      expect(r.readiness.filter((c) => c.dimension !== "connection").every((c) => c.state === "revoked")).toBe(true);
    }
  });

  it("covers every declared lifecycle state", () => {
    expect(CONNECTION_LIFECYCLE_STATES).toHaveLength(10);
  });
});

describe("resolveConnectionState: evidence rules", () => {
  it("never infers connected from a token, binding, installation or callback alone", () => {
    for (const verification of ["none", "runtime"] as const) {
      expect(resolve(connection({ status: "active", verification, lastVerifiedAt: null })).lifecycle).toBe("unverified");
    }
    expect(resolve(connection({ source: "organization_installation", status: "pending" })).lifecycle).toBe("unverified");
  });

  it("per-user runtime-only connection is unverified, never awaiting authorization", () => {
    const r = resolve(connection({ source: "managed_intent", subject: "user", status: "pending", verification: "runtime" }));
    expect(r.lifecycle).toBe("unverified");
    expect(r.reasonCode).toBe("verified_only_at_use");
  });

  it("per-user connection becomes connected only with a verified operation", () => {
    const conn = connection({ source: "managed_intent", subject: "user", status: "pending", verification: "runtime" });
    expect(resolve(conn, { providerOperation: read("succeeded", ago(1000)) }).lifecycle).toBe("connected");
  });

  it("treats the registry owner's readback as evidence", () => {
    const r = resolve(connection({ verification: "readback", lastVerifiedAt: ago(HOUR) }));
    expect(r.lifecycle).toBe("connected");
    expect(r.reasonCode).toBe("registry_readback");
  });

  it("stale evidence makes the connection unverified, not connected", () => {
    const r = resolve(connection(), { providerOperation: read("succeeded", ago(48 * HOUR)) });
    expect(r.lifecycle).toBe("unverified");
    expect(r.reasonCode).toBe("evidence_stale");
    expect(r.readiness.find((c) => c.dimension === "connection")?.state).toBe("stale");
  });

  it("honours a caller-supplied freshness window", () => {
    const r = resolve(connection(), { providerOperation: read("succeeded", ago(2 * HOUR)) }, { freshForMs: HOUR });
    expect(r.lifecycle).toBe("unverified");
  });

  it("explicit authorization expiry requires reauthorization", () => {
    const r = resolve(connection(), { providerOperation: read("succeeded", ago(1000)), authorizationExpiresAt: ago(60_000) });
    expect(r.lifecycle).toBe("reauthorization_required");
    expect(r.reasonCode).toBe("authorization_expired");
  });

  it("an expiry in the future does not affect the state", () => {
    const r = resolve(connection(), { providerOperation: read("succeeded", ago(1000)), authorizationExpiresAt: ahead(HOUR) });
    expect(r.lifecycle).toBe("connected");
  });

  it("an expired authorization intent is not awaiting authorization", () => {
    const r = resolve(null, { pendingAuthorization: { intentRef: "intent-1", createdAt: ago(2 * HOUR), expiresAt: ago(HOUR) } });
    expect(r.lifecycle).toBe("not_connected");
    expect(r.reasonCode).toBe("authorization_intent_expired");
  });

  it("conflicting observations: the newest wins", () => {
    const newerSuccess = resolve(connection({ status: "degraded", updatedAt: ago(3 * HOUR) }), { providerOperation: read("succeeded", ago(HOUR)) });
    expect(newerSuccess.lifecycle).toBe("connected");
    const newerFailure = resolve(connection(), { probe: read("succeeded", ago(3 * HOUR)), providerOperation: read("failed", ago(HOUR)) });
    expect(newerFailure.lifecycle).toBe("degraded");
  });

  it("conflicting observations at the same instant: the failure wins", () => {
    const at = ago(HOUR);
    const r = resolve(connection(), { probe: read("succeeded", at, "probe-1"), providerOperation: read("failed", at, "op-1") });
    expect(r.lifecycle).toBe("degraded");
  });

  it("is order-independent and deterministic", () => {
    const evidence: ConnectionEvidence = { probe: read("failed", ago(2 * HOUR)), providerOperation: read("succeeded", ago(HOUR)) };
    expect(resolve(connection(), evidence)).toEqual(resolve(connection(), { ...evidence }));
  });

  it("rejects an invalid evaluation time", () => {
    expect(() => resolveConnectionState({ connection: null, now: "not-a-date" })).toThrow();
  });
});

describe("resolveConnectionState: eight independent readiness dimensions", () => {
  it("always returns all eight dimensions in order", () => {
    expect(resolve(null).readiness.map((c) => c.dimension)).toEqual([...READINESS_DIMENSIONS]);
  });

  it("missing evidence is unknown, never filled in", () => {
    const r = resolve(connection(), { providerOperation: read("succeeded", ago(1000)) });
    for (const c of r.readiness.filter((x) => x.dimension !== "connection")) {
      expect(c.state).toBe("unknown");
      expect(c.reasonCode).toBe("not_reported");
      expect(c.evidenceRefs).toEqual([]);
    }
  });

  it("partial capability access stays independent of a verified connection", () => {
    const r = resolve(connection(), {
      providerOperation: read("succeeded", ago(1000)),
      dimensions: {
        execution: { state: "partial", reasonCode: "read_only", evidenceRefs: ["cap-1"], source: "capability-fabric", observedAt: ago(1000), scope: { accountRef: "hubspot:portal-1", resources: ["contacts"] } },
        persistence: { state: "blocked", reasonCode: "retention_not_permitted", evidenceRefs: ["pol-1"], source: "govern", observedAt: ago(1000), recoveryAction: "request_retention_grant" },
      },
    });
    expect(r.lifecycle).toBe("connected");
    const execution = r.readiness.find((c) => c.dimension === "execution");
    expect(execution?.state).toBe("partial");
    expect(execution?.scope?.accountRef).toBe("hubspot:portal-1");
    expect(r.readiness.find((c) => c.dimension === "persistence")?.recoveryAction).toBe("request_retention_grant");
  });

  it("stale or expired dimension evidence is reported as stale", () => {
    const r = resolve(connection(), {
      providerOperation: read("succeeded", ago(1000)),
      dimensions: {
        discovery: { state: "verified", reasonCode: "tools_listed", evidenceRefs: ["d-1"], source: "mcp-discovery", observedAt: ago(48 * HOUR), verifiedAt: ago(48 * HOUR) },
        authorization: { state: "verified", reasonCode: "grant_active", evidenceRefs: ["g-1"], source: "one-access", observedAt: ago(1000), verifiedAt: ago(1000), expiresAt: ago(10) },
      },
    });
    expect(r.readiness.find((c) => c.dimension === "discovery")).toMatchObject({ state: "stale", reasonCode: "evidence_stale" });
    expect(r.readiness.find((c) => c.dimension === "authorization")).toMatchObject({ state: "stale", reasonCode: "evidence_expired" });
  });

  it("revoked authorization blocks authorization but leaves other owner reports intact", () => {
    const r = resolve(connection(), {
      authorizationInvalid: { reasonCode: "consent_revoked", observedAt: ago(1000), evidenceRef: "rev-1", source: "one-access" },
      dimensions: { continuity: { state: "verified", reasonCode: "checkpoint_ok", evidenceRefs: ["c-1"], source: "continuity", observedAt: ago(1000), verifiedAt: ago(1000) } },
    });
    expect(r.readiness.find((c) => c.dimension === "authorization")?.state).toBe("blocked");
    expect(r.readiness.find((c) => c.dimension === "continuity")?.state).toBe("verified");
  });

  it("is presentation only: it never claims authority", () => {
    const r = resolve(connection(), { providerOperation: read("succeeded", ago(1000)) });
    expect(r.authoritative).toBe(false);
    expect(Object.keys(r)).not.toContain("allowed");
  });
});

describe("resolveConnectionState: redacted projections", () => {
  it("resolves a projection that keeps only the six registry fields it reads, exactly as the full row", () => {
    const full = connection({ verification: "readback", lastVerifiedAt: "2026-11-25T11:00:00.000Z" });
    const projection: ConnectionStateSubject = {
      id: full.id,
      source: full.source,
      status: full.status,
      verification: full.verification,
      lastVerifiedAt: full.lastVerifiedAt,
      updatedAt: full.updatedAt,
    };
    expect(resolveConnectionState({ connection: projection, now: NOW })).toEqual(
      resolveConnectionState({ connection: full, now: NOW }),
    );
  });
});
