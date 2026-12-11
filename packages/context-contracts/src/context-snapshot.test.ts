import { describe, expect, it } from "vitest";

import type { ActiveContextBundle } from "./active-context.js";
import {
  bindContextToModelAttempt,
  buildAuthorizedContextSnapshot,
  buildModelContextPayload,
  checkContextSnapshotUsable,
  formatContextSnapshotRef,
  parseContextSnapshotRefString,
  validateAuthorizedContextSnapshot,
  verifyContextVersion,
  type AuthorizedContextSnapshot,
  type BuildAuthorizedContextSnapshotInput,
} from "./context-snapshot.js";

const ISSUED_AT = "2026-11-05T10:00:00.000Z";
const scope = {
  tenantId: "tenant-a",
  workspaceId: "workspace-a",
  principalId: "principal-a",
};

function bundle(overrides: Record<string, unknown> = {}): ActiveContextBundle {
  return {
    contextId: "ctx-1",
    tenantId: "tenant-a",
    principal: { principalId: "principal-a", sessionId: "s-1", roles: [], permissions: [], workspaceId: "workspace-a" },
    projection: { projectionId: "p-1", requestedScopes: ["entity"], relationshipTraversal: { requested: 1, applied: 1, maximum: 2 } },
    selection: { entityId: "account-a", fields: {} },
    entityContext: { entityId: "account-a" },
    entity360: null,
    formation: {},
    knowledge: {
      items: [{ knowledgeId: "k-1", summary: "Renewal playbook", sourceRefs: ["doc:playbook"], authority: "derived", role: "canonical_fact" }],
      completeness: "partial",
      missingSources: ["crm"],
    },
    memory: {
      session: [],
      user: [],
      work: [{ memoryId: "m-1", summary: "Candidate note", sourceRefs: ["mem:1"], observedAt: ISSUED_AT, governanceState: "approved" }],
      entity: [],
      organization: [
        { memoryId: "m-2", summary: "Approved policy", sourceRefs: ["mem:2"], observedAt: ISSUED_AT, governanceState: "approved", approvalId: "ap-1" },
      ],
    },
    evidence: {
      items: [
        { evidenceId: "e-1", sourceRef: "crm:opp-1", observedAt: ISSUED_AT, freshness: "live", authority: "system_of_record", summary: "Opportunity open", redacted: false, role: "canonical_fact" },
        { evidenceId: "e-2", sourceRef: "email:old", observedAt: "2025-01-01T00:00:00.000Z", freshness: "stale", authority: "derived", summary: "Old thread", redacted: false },
      ],
      aiOutputs: [{ outputId: "o-1", content: "Likely at risk", evidenceIds: ["e-1"], uncertainty: [] }],
    },
    capabilities: [
      { capabilityId: "crm.read", allowed: true, reason: "granted", requiresApproval: false },
      { capabilityId: "crm.write", allowed: true, reason: "granted", requiresApproval: true },
      { capabilityId: "billing.refund", allowed: false, reason: "denied", requiresApproval: true },
    ],
    policy: {
      policyId: "pol-1",
      version: "7",
      evaluatedAt: ISSUED_AT,
      maximumRelationshipDepth: 2,
      redactedFields: [],
      allowDegradedEntity360: false,
      allowedScopes: ["entity", "evidence"],
    },
    freshness: {
      status: "mixed",
      sources: [
        { sourceRef: "crm:opp-1", observedAt: ISSUED_AT, status: "live" },
        { sourceRef: "email:old", observedAt: "2025-01-01T00:00:00.000Z", status: "stale" },
      ],
    },
    uncertainty: { items: [{ code: "owner_unknown", summary: "Owner not confirmed", sourceRefs: ["crm:opp-1"] }], unresolvedLinkCount: 1 },
    returnState: { route: "/" },
    assemblyIntent: { purpose: "renewal risk summary", workId: "work-1" },
    receipt: { configSha: null, configAuthority: "unknown", policyId: "pol-1", policyVersion: "7", assembledAt: ISSUED_AT, sourceRefs: ["crm:opp-1"] },
    workRoot: null,
    expiresAt: "2026-11-05T10:30:00.000Z",
    ...overrides,
  } as unknown as ActiveContextBundle;
}

function input(over: Partial<BuildAuthorizedContextSnapshotInput> = {}): BuildAuthorizedContextSnapshotInput {
  return { snapshotId: "snap-1", bundle: bundle(), scope, issuedAt: ISSUED_AT, maxEstimatedTokens: 4000, ...over };
}

async function assembled(over: Partial<BuildAuthorizedContextSnapshotInput> = {}): Promise<AuthorizedContextSnapshot> {
  const result = await buildAuthorizedContextSnapshot(input(over));
  if (result.status !== "assembled") throw new Error(`denied: ${result.reason}`);
  return result.snapshot;
}

describe("buildAuthorizedContextSnapshot", () => {
  it("packages anchors, unknowns, constraints, capability references and expiry", async () => {
    const snapshot = await assembled();
    expect(snapshot.contextVersion).toMatch(/^ctxv1-[a-f0-9]{32}$/);
    expect(validateAuthorizedContextSnapshot(snapshot)).toEqual([]);
    expect(await verifyContextVersion(snapshot)).toBe(true);
    expect(snapshot.items.every((item) => item.anchorIds.length > 0)).toBe(true);
    expect(snapshot.permittedCapabilities.map((c) => c.capabilityId)).toEqual(["crm.read", "crm.write"]);
    expect(snapshot.selection.withheldCapabilityCount).toBe(1);
    expect(snapshot.unknowns.map((u) => u.kind)).toEqual(
      expect.arrayContaining(["missing_source", "stale_source", "reported_uncertainty", "unresolved_link", "unknown_config_pin"])
    );
    expect(snapshot.expiry.expiresAt).toBe("2026-11-05T10:05:00.000Z");
    expect(snapshot.expiry.resumeRequiresRecheck).toBe(true);
  });

  it("reports an unresolved requested Work as a blocking unknown, not a stub", async () => {
    const snapshot = await assembled();
    expect(snapshot.unknowns.some((u) => u.blocking && u.summary.includes("work-1"))).toBe(true);
  });

  it("never lets a derived source or unapproved memory carry a truth role", async () => {
    const snapshot = await assembled();
    const knowledge = snapshot.items.find((item) => item.kind === "knowledge");
    expect(knowledge?.role).toBe("context_item");
    const memory = Object.fromEntries(snapshot.items.filter((i) => i.kind === "memory").map((i) => [i.itemId, i.role]));
    expect(memory["item:memory:m-1"]).toBe("memory_candidate");
    expect(memory["item:memory:m-2"]).toBe("approved_memory");
  });

  it("produces the same version for identical authorized content", async () => {
    const a = await assembled({ snapshotId: "snap-a" });
    const b = await assembled({ snapshotId: "snap-b", bundle: bundle({ contextId: "ctx-other" }) });
    expect(a.contextVersion).toBe(b.contextVersion);
    const changed = await assembled({ bundle: bundle({ policy: { ...bundle().policy, allowedScopes: ["entity"] } }) });
    expect(changed.contextVersion).not.toBe(a.contextVersion);
  });

  it("drops lowest-priority items first and records the truncation", async () => {
    const full = await assembled();
    const tight = await assembled({ maxEstimatedTokens: full.budget.estimatedTokens - 60 });
    expect(tight.budget.truncated).toBe(true);
    expect(tight.budget.droppedItemCount).toBeGreaterThan(0);
    expect(tight.budget.estimatedTokens).toBeLessThanOrEqual(tight.budget.maxEstimatedTokens);
    expect(tight.unknowns.some((u) => u.kind === "truncated_by_budget")).toBe(true);
    expect(validateAuthorizedContextSnapshot(tight)).toEqual([]);
  });

  it("admits memory by class and scope, never by the service that wrote it", async () => {
    const memory = (id: string, classification: NonNullable<ActiveContextBundle["memory"]["user"][number]["classification"]>) => ({
      memoryId: id,
      summary: id,
      sourceRefs: [`mem:${id}`],
      observedAt: ISSUED_AT,
      governanceState: "approved" as const,
      approvalId: "ap-1",
      classification,
    });
    const snapshot = await assembled({
      scope: { ...scope, agentId: "agent-a" },
      bundle: bundle({
        memory: {
          session: [],
          work: [],
          entity: [],
          user: [
            memory("own-user", { scope: { class: "user", tenantId: "tenant-a", principalId: "principal-a" }, category: "preference", sensitivity: "internal", origin: "service-x" }),
            memory("other-user", { scope: { class: "user", tenantId: "tenant-a", principalId: "principal-b" }, category: "preference", sensitivity: "internal" }),
          ],
          organization: [
            memory("org", { scope: { class: "organizational", tenantId: "tenant-a" }, category: "decision", sensitivity: "internal" }),
            memory("other-tenant-org", { scope: { class: "organizational", tenantId: "tenant-b" }, category: "decision", sensitivity: "internal" }),
            memory("restricted-org", { scope: { class: "organizational", tenantId: "tenant-a" }, category: "decision", sensitivity: "restricted" }),
            memory("own-agent", { scope: { class: "agentic", tenantId: "tenant-a", agentId: "agent-a" }, category: "lesson", sensitivity: "internal" }),
            memory("other-agent", { scope: { class: "agentic", tenantId: "tenant-a", agentId: "agent-b" }, category: "lesson", sensitivity: "internal" }),
          ],
        },
      }),
    });
    const ids = snapshot.items.filter((item) => item.kind === "memory").map((item) => item.itemId).sort();
    expect(ids).toEqual(["item:memory:org", "item:memory:own-agent", "item:memory:own-user"]);
    expect(snapshot.selection.exclusions.length).toBe(4);
  });

  it("denies when required sections alone exceed the budget", async () => {
    const result = await buildAuthorizedContextSnapshot(input({ maxEstimatedTokens: 10 }));
    expect(result).toMatchObject({ status: "denied", reason: "budget_unsatisfiable" });
  });

  it("denies a bundle that does not match the trusted scope", async () => {
    expect(await buildAuthorizedContextSnapshot(input({ scope: { ...scope, tenantId: "tenant-b" } }))).toMatchObject({ reason: "tenant_mismatch" });
    expect(await buildAuthorizedContextSnapshot(input({ scope: { ...scope, principalId: "principal-b" } }))).toMatchObject({ reason: "principal_mismatch" });
    expect(await buildAuthorizedContextSnapshot(input({ scope: { ...scope, workspaceId: "workspace-b" } }))).toMatchObject({ reason: "workspace_mismatch" });
  });

  it("denies an already expired bundle and caps expiry at the bundle expiry", async () => {
    expect(await buildAuthorizedContextSnapshot(input({ bundle: bundle({ expiresAt: ISSUED_AT }) }))).toMatchObject({ reason: "bundle_expired" });
    const capped = await assembled({ bundle: bundle({ expiresAt: "2026-11-05T10:01:00.000Z" }) });
    expect(capped.expiry.expiresAt).toBe("2026-11-05T10:01:00.000Z");
  });

  it("redacts credential material before it can reach the snapshot", async () => {
    const snapshot = await assembled({
      bundle: bundle({
        evidence: {
          items: [{ evidenceId: "e-9", sourceRef: "doc:leak", observedAt: ISSUED_AT, freshness: "live", authority: "derived", summary: "token Bearer abcdefghijklmnopqrstuvwxyz0123", redacted: false }],
          aiOutputs: [],
        },
      }),
    });
    expect(JSON.stringify(snapshot.items)).not.toContain("abcdefghijklmnopqrstuvwxyz0123");
    expect(snapshot.redaction.count).toBeGreaterThan(0);
  });
});

describe("validateAuthorizedContextSnapshot", () => {
  it("flags dangling anchors, anchorless items and leaked credentials", async () => {
    const snapshot = await assembled();
    const broken: AuthorizedContextSnapshot = {
      ...snapshot,
      items: [
        { ...snapshot.items[0], anchorIds: ["anchor:missing"] },
        { ...snapshot.items[1], anchorIds: [] },
        { ...snapshot.items[2], content: "Bearer abcdefghijklmnopqrstuvwxyz0123" },
      ],
    };
    const codes = validateAuthorizedContextSnapshot(broken).map((i) => i.code);
    expect(codes).toEqual(expect.arrayContaining(["dangling_anchor_reference", "item_without_anchor", "credential_material_present"]));
  });
});

describe("checkContextSnapshotUsable", () => {
  const recheckBase = { ...scope, now: "2026-11-05T10:01:00.000Z" };

  it("accepts a current snapshot for the same actor", async () => {
    expect(checkContextSnapshotUsable(await assembled(), recheckBase)).toEqual({ usable: true });
  });

  it("refuses another tenant, workspace or principal", async () => {
    const snapshot = await assembled();
    expect(checkContextSnapshotUsable(snapshot, { ...recheckBase, tenantId: "tenant-b" })).toMatchObject({ reason: "tenant_mismatch" });
    expect(checkContextSnapshotUsable(snapshot, { ...recheckBase, workspaceId: "workspace-b" })).toMatchObject({ reason: "workspace_mismatch" });
    expect(checkContextSnapshotUsable(snapshot, { ...recheckBase, principalId: "principal-b" })).toMatchObject({ reason: "principal_mismatch" });
  });

  it("refuses expired, policy-changed and config-changed snapshots", async () => {
    const snapshot = await assembled();
    expect(checkContextSnapshotUsable(snapshot, { ...recheckBase, now: "2026-11-05T10:05:00.000Z" })).toMatchObject({ reason: "expired" });
    expect(checkContextSnapshotUsable(snapshot, { ...recheckBase, currentPolicyVersion: "8" })).toMatchObject({ reason: "policy_version_changed" });
    expect(checkContextSnapshotUsable(snapshot, { ...recheckBase, currentConfigSha: "a".repeat(64) })).toMatchObject({ reason: "config_changed" });
  });

  it("refuses after a permission or work invalidation newer than issuance", async () => {
    const snapshot = await assembled();
    const permission = { tenantId: "tenant-a", cause: "permission" as const, principalId: "principal-a", occurredAt: "2026-11-05T10:00:30.000Z" };
    expect(checkContextSnapshotUsable(snapshot, { ...recheckBase, invalidations: [permission] })).toMatchObject({ reason: "invalidated" });
    const older = { ...permission, occurredAt: "2026-11-05T09:00:00.000Z" };
    expect(checkContextSnapshotUsable(snapshot, { ...recheckBase, invalidations: [older] })).toEqual({ usable: true });
    const otherPrincipal = { ...permission, principalId: "principal-z" };
    expect(checkContextSnapshotUsable(snapshot, { ...recheckBase, invalidations: [otherPrincipal] })).toEqual({ usable: true });
  });
});

describe("bindContextToModelAttempt", () => {
  it("returns the payload and a link that pins snapshot, version and payload digest", async () => {
    const snapshot = await assembled();
    const result = await bindContextToModelAttempt({
      snapshot,
      attemptId: "attempt-1",
      runId: "run-1",
      recheck: { ...scope, now: "2026-11-05T10:01:00.000Z" },
    });
    expect(result.status).toBe("bound");
    if (result.status !== "bound") return;
    expect(result.link.snapshot.contextVersion).toBe(snapshot.contextVersion);
    expect(result.link.workId).toBe("work-1");
    expect(result.link.payloadDigest).toMatch(/^[a-f0-9]{64}$/);
    const serialized = JSON.stringify(result.payload);
    expect(serialized).not.toContain("tenant-a");
    expect(serialized).not.toContain("principal-a");
    expect(serialized).not.toContain("billing.refund");
    expect(result.payload).toEqual(buildModelContextPayload(snapshot));
  });

  it("refuses to bind when authority no longer holds", async () => {
    const result = await bindContextToModelAttempt({
      snapshot: await assembled(),
      attemptId: "attempt-2",
      recheck: { ...scope, principalId: "principal-b", now: "2026-11-05T10:01:00.000Z" },
    });
    expect(result).toMatchObject({ status: "refused", reason: "principal_mismatch" });
  });
});

describe("snapshot reference string", () => {
  it("round-trips for SpineAgentWork.contextSnapshotRef", async () => {
    const snapshot = await assembled();
    const text = formatContextSnapshotRef(snapshot);
    expect(parseContextSnapshotRefString(text)).toEqual({ snapshotId: "snap-1", contextVersion: snapshot.contextVersion });
    expect(parseContextSnapshotRefString("snap-1")).toBeNull();
  });
});
