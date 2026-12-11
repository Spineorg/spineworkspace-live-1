import { z } from "zod";
import { contentHash, D1PolicySource, hashPolicySnapshot, type ActorContext, type D1Like } from "@spineworkspace/capability";
import { ReviewDenied } from "./human-decisions";

const PolicyChange = z.object({
  expectedPolicyId: z.string().min(1).max(240), expectedPolicyHash: z.string().regex(/^[a-f0-9]{64}$/),
  idempotencyKey: z.string().min(8).max(160), reason: z.string().trim().min(1).max(2000),
  decisionTtlSeconds: z.number().int().min(30).max(3600),
  approverRoles: z.array(z.enum(["Owner", "Admin", "Approver", "Manager"])).min(2).max(4),
  blockedCapabilityIds: z.array(z.string().regex(/^[a-zA-Z0-9_.:-]{1,160}$/)).max(100),
}).strict().refine(value => value.approverRoles.includes("Owner") && value.approverRoles.includes("Admin") &&
  new Set(value.approverRoles).size === value.approverRoles.length && new Set(value.blockedCapabilityIds).size === value.blockedCapabilityIds.length);

export async function readConsolePolicy(db: D1Like, tenantId: string) {
  const snapshot = await new D1PolicySource(db).snapshotFor(tenantId);
  const stored = await db.prepare(`SELECT id, snapshot_json, created_at FROM governance_policy_snapshots
    WHERE tenant_id = ? ORDER BY created_at DESC, id DESC LIMIT 1`).bind(tenantId)
    .first<{ id: string; snapshot_json: string; created_at: string }>();
  if (stored && stored.id !== snapshot.id) throw new Error("policy_readback_changed");
  const hash = await hashPolicySnapshot(snapshot);
  return { snapshot, stored, hash, publicPolicy: {
    source: stored ? "persisted" as const : "default" as const,
    id: snapshot.id, version: snapshot.version, hash,
    approvalRiskThreshold: snapshot.approvalRiskThreshold,
    approvalReversibilities: [...snapshot.approvalReversibilities],
    ...(snapshot.blockedRiskThreshold ? { blockedRiskThreshold: snapshot.blockedRiskThreshold } : {}),
    blockedCapabilityIds: [...snapshot.blockedCapabilityIds], approverRoles: [...snapshot.approverRoles],
    decisionTtlSeconds: snapshot.decisionTtlSeconds, evidenceRequirements: [...snapshot.evidenceRequirements],
  } };
}

export async function changeConsolePolicy(db: D1Like, actor: ActorContext, body: unknown) {
  if (!actor.roles.some(role => ["Owner", "Admin"].includes(role))) throw new ReviewDenied("policy_admin_required", 403);
  const parsed = PolicyChange.safeParse(body);
  if (!parsed.success) throw new ReviewDenied("invalid_policy_change", 400);
  const input = { ...parsed.data, approverRoles: [...parsed.data.approverRoles].sort(), blockedCapabilityIds: [...parsed.data.blockedCapabilityIds].sort() };
  const requestHash = await contentHash({ ...input, actorId: actor.actorId, workspaceId: actor.workspaceId });
  const prior = await db.prepare(`SELECT c.policy_id, c.version, c.request_hash FROM governance_policy_changes c
    JOIN governance_policy_snapshots s ON s.id = c.policy_id AND s.tenant_id = c.tenant_id AND s.snapshot_json = c.snapshot_json
    WHERE c.tenant_id = ? AND c.request_id = ?`).bind(actor.tenantId, input.idempotencyKey)
    .first<{ policy_id: string; version: string; request_hash: string }>();
  if (prior) {
    if (prior.request_hash !== requestHash) throw new ReviewDenied("policy_request_conflict");
    return { accepted: true, policyId: prior.policy_id, version: prior.version };
  }
  const current = await readConsolePolicy(db, actor.tenantId);
  if (current.snapshot.id !== input.expectedPolicyId || current.hash !== input.expectedPolicyHash)
    throw new ReviewDenied("policy_revision_conflict");
  const revisionRow = await db.prepare("SELECT MAX(revision) AS revision FROM governance_policy_changes WHERE tenant_id = ?")
    .bind(actor.tenantId).first<{ revision: number | null }>();
  if (!revisionRow || (revisionRow.revision !== null && !Number.isSafeInteger(revisionRow.revision))) throw new Error("policy_revision_unavailable");
  const revision = (revisionRow.revision ?? 0) + 1;
  const policyId = `pol_${crypto.randomUUID()}`;
  const version = `console-${revision}`;
  const previousTime = current.stored ? Date.parse(current.stored.created_at) : 0;
  if (!Number.isFinite(previousTime)) throw new Error("policy_timestamp_invalid");
  const changedAt = new Date(Math.max(Date.now(), previousTime + 1)).toISOString();
  const snapshot = { ...current.snapshot, id: policyId, version,
    approverRoles: input.approverRoles, blockedCapabilityIds: input.blockedCapabilityIds,
    decisionTtlSeconds: input.decisionTtlSeconds };
  // Empty/default and persisted races share one atomic CAS. The trigger writes
  // the snapshot in this statement's transaction, or neither record survives.
  const result = await db.prepare(`INSERT INTO governance_policy_changes
    (id, tenant_id, workspace_id, policy_id, previous_policy_id, previous_policy_hash,
     version, revision, snapshot_json, changed_by, changed_at, reason, request_id, request_hash)
    SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
    WHERE COALESCE((SELECT snapshot_json FROM governance_policy_snapshots
      WHERE tenant_id = ? ORDER BY created_at DESC, id DESC LIMIT 1), '') = ?
    ON CONFLICT DO NOTHING`).bind(`gpc_${crypto.randomUUID()}`, actor.tenantId, actor.workspaceId, policyId,
      current.snapshot.id, current.hash, version, revision, JSON.stringify(snapshot), actor.actorId, changedAt,
      input.reason, input.idempotencyKey, requestHash, actor.tenantId, current.stored?.snapshot_json ?? "").run();
  if (!result.success || typeof result.meta?.changes !== "number") throw new Error("policy_write_unavailable");
  const recorded = await db.prepare(`SELECT c.policy_id, c.version, c.request_hash, c.snapshot_json
    FROM governance_policy_changes c JOIN governance_policy_snapshots s
      ON s.id = c.policy_id AND s.tenant_id = c.tenant_id AND s.snapshot_json = c.snapshot_json
    WHERE c.tenant_id = ? AND c.request_id = ?`).bind(actor.tenantId, input.idempotencyKey)
    .first<{ policy_id: string; version: string; request_hash: string; snapshot_json: string }>();
  if (!recorded || recorded.request_hash !== requestHash) throw new ReviewDenied("policy_revision_conflict");
  return { accepted: true, policyId: recorded.policy_id, version: recorded.version };
}
