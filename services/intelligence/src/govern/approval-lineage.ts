import {
  assertDistinctApprovalLineage,
  mintApprovalArtifactId,
  AuthorityLineageError,
} from "@spineworkspace/capability";
import type { Proposal } from "@spineworkspace/types";
import type { Env } from "./types";

export interface CanonicalApprovalRecord {
  approval_id: string;
  proposal_id: string;
  tenant_id: string;
  reviewed_by: string;
  reviewed_at: string;
  plan_hash: string;
  capability_id?: string;
  trace_id: string;
}

export { AuthorityLineageError };

async function hashPlan(proposal: Proposal): Promise<string> {
  const payload = JSON.stringify({
    action_type: proposal.action_type,
    action_target: proposal.action_target,
    action_parameters: proposal.action_parameters,
    action_description: proposal.action_description,
  });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(payload));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function createCanonicalApprovalRecord(
  env: Env,
  proposal: Proposal,
  reviewed_by: string
): Promise<CanonicalApprovalRecord> {
  const approval_id = mintApprovalArtifactId();
  assertDistinctApprovalLineage(approval_id, proposal.id);

  const record: CanonicalApprovalRecord = {
    approval_id,
    proposal_id: proposal.id,
    tenant_id: proposal.tenant_id,
    reviewed_by,
    reviewed_at: new Date().toISOString(),
    plan_hash: await hashPlan(proposal),
    capability_id: proposal.action_target?.tool,
    trace_id: proposal.lineage_id,
  };

  await env.D1.prepare(
    `INSERT INTO governance_data (id, type, proposal_type, proposal_data, status, proposed_by, proposed_at, created_at, updated_at)
     VALUES (?, 'canonical_approval', 'approval_artifact', ?, 'approved', ?, ?, ?, ?)`
  )
    .bind(
      approval_id,
      JSON.stringify(record),
      reviewed_by,
      record.reviewed_at,
      record.reviewed_at,
      record.reviewed_at
    )
    .run();

  return record;
}

export async function requireExecutionApprovalLineage(
  env: Env,
  proposal: Proposal
): Promise<string> {
  const pkg = await env.D1.prepare(
    `SELECT approval_id FROM execution_packages WHERE proposal_id = ? AND tenant_id = ? LIMIT 1`
  )
    .bind(proposal.id, proposal.tenant_id)
    .first<{ approval_id: string | null }>();

  const approvalId = pkg?.approval_id ?? null;
  assertDistinctApprovalLineage(approvalId, proposal.id);
  return approvalId!;
}
