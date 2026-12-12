/** Invitation token identifies a request. Only a verified matching email can accept it. */
import type { InvitationAcceptResult, InvitationAcceptFailure } from "@spineworkspace/types";
import { writeMembershipAudit } from "./authority";
export interface AcceptInvitationInput {
  db: D1Database;
  token: string;
  name?: string;
  principalId: string;
  verifiedEmail: string;
  reviewHash?: string;
  policyVersion: string;
  correlationId?: string | null;
}
type Row = {
  id: string;
  tenant_id: string;
  tenant_name: string;
  principal_id: string;
  email: string;
  role: string;
  status: string;
  metadata: string;
};
const activeTenant =
  "EXISTS(SELECT 1 FROM tenants t WHERE t.id=tenant_users.tenant_id AND lower(COALESCE(t.status,'active'))='active')";
const fail = (
  code: InvitationAcceptFailure["code"],
  status: InvitationAcceptFailure["status"],
  message: string
): InvitationAcceptFailure => ({ ok: false, code, status, message });
async function hashToken(token: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
async function inspect(input: AcceptInvitationInput, auditDenial = false) {
  if (!input.verifiedEmail.trim() || !input.principalId.trim())
    return fail("unauthenticated", 401, "A verified email is required to accept an invitation");
  if (!input.token || input.token.length > 512)
    return fail("invitation_not_found", 404, "This invitation is unavailable");
  const tokenHash = await hashToken(input.token);
  const query = await input.db
    .prepare(
      `SELECT id,tenant_id,principal_id,email,role,status,metadata,
    (SELECT name FROM tenants t WHERE t.id=tenant_users.tenant_id) tenant_name
    FROM tenant_users WHERE json_valid(metadata) AND (json_extract(metadata,'$.invitation_token')=? OR json_extract(metadata,'$.invitation_acceptance.tokenHash')=?) AND ${activeTenant} LIMIT 2`
    )
    .bind(input.token, tokenHash)
    .all<Row>();
  if (query.success !== true || !Array.isArray(query.results))
    throw new Error("invitation_store_unavailable");
  if (query.results.length !== 1)
    return fail("invitation_not_found", 404, "This invitation is unavailable");
  const row = query.results[0],
    metadata = JSON.parse(row.metadata) as Record<string, unknown>;
  if (row.email.trim().toLowerCase() !== input.verifiedEmail.trim().toLowerCase()) {
    if (auditDenial)
      await writeMembershipAudit(input.db, {
        tenantId: row.tenant_id,
        principalId: input.principalId,
        actorId: input.principalId,
        action: "invitation.rejected",
        subjectId: row.id,
        decision: "denied",
        reason: "invitation_email_mismatch",
        policyVersion: input.policyVersion,
        correlationId: input.correlationId ?? null,
      });
    return fail(
      "invitation_email_mismatch",
      403,
      "Sign in with the verified address that received this invitation"
    );
  }
  const acceptance = metadata.invitation_acceptance as
    | { tokenHash?: unknown; principalId?: unknown; auditId?: unknown }
    | undefined;
  if (
    row.status === "active" &&
    row.principal_id === input.principalId &&
    acceptance?.tokenHash === tokenHash &&
    acceptance.principalId === input.principalId &&
    typeof acceptance.auditId === "string"
  ) {
    const audit = await input.db
      .prepare(
        "SELECT id FROM membership_audit WHERE id=? AND tenant_id=? AND principal_id=? AND subject_id=? AND action='invitation.accepted' AND decision='allowed'"
      )
      .bind(acceptance.auditId, row.tenant_id, input.principalId, row.id)
      .first<{ id: string }>();
    if (!audit) throw new Error("invitation_store_unavailable");
    return {
      ok: true as const,
      row,
      metadata,
      tokenHash,
      auditId: acceptance.auditId,
      accepted: true,
    };
  }
  if (row.status !== "invited" || metadata.invitation_token !== input.token)
    return fail("invitation_already_accepted", 409, "This invitation is no longer pending");
  const expires =
    typeof metadata.invitation_expires_at === "string"
      ? Date.parse(metadata.invitation_expires_at)
      : NaN;
  if (!Number.isFinite(expires) || expires <= Date.now())
    return fail("invitation_expired", 410, "This invitation has expired");
  return { ok: true as const, row, metadata, tokenHash, auditId: null, accepted: false };
}
export async function previewInvitation(input: AcceptInvitationInput) {
  try {
    const result = await inspect(input);
    if (result.ok === false) return result;
    const reviewHash = await hashToken(
      JSON.stringify([
        result.row.id,
        result.row.tenant_id,
        result.row.tenant_name,
        result.row.email.trim().toLowerCase(),
        result.row.role,
        result.tokenHash,
      ])
    );
    return {
      ok: true as const,
      invitation: {
        reviewHash,
        id: result.row.id,
        tenantId: result.row.tenant_id,
        tenantName: result.row.tenant_name,
        email: result.row.email,
        role: result.row.role,
        accepted: result.accepted,
      },
    };
  } catch {
    return fail(
      "invitation_store_unavailable",
      503,
      "Invitation review is temporarily unavailable"
    );
  }
}
export async function acceptInvitation(
  input: AcceptInvitationInput
): Promise<InvitationAcceptResult> {
  try {
    const result = await inspect(input, true);
    if (result.ok === false) return result;
    const { row, metadata, tokenHash } = result;
    const reviewHash = await hashToken(
      JSON.stringify([
        row.id,
        row.tenant_id,
        row.tenant_name,
        row.email.trim().toLowerCase(),
        row.role,
        tokenHash,
      ])
    );
    if (input.reviewHash !== reviewHash)
      return fail(
        "invitation_changed",
        409,
        "This invitation changed. Review it again before accepting"
      );
    let auditId = result.auditId;
    if (!result.accepted) {
      auditId = `aud_${crypto.randomUUID()}`;
      const next: Record<string, unknown> = {
        ...metadata,
        invitation_acceptance: { tokenHash, principalId: input.principalId, auditId },
      };
      delete next.invitation_token;
      delete next.invitation_expires_at;
      const now = new Date().toISOString();
      const writes = await input.db.batch([
        input.db
          .prepare(
            `UPDATE tenant_users SET status='active',principal_id=?,name=COALESCE(?,name),metadata=?,updated_at=?
          WHERE id=? AND tenant_id=? AND status='invited' AND metadata=? AND lower(email)=? AND json_extract(metadata,'$.invitation_token')=?
          AND role=? AND (SELECT name FROM tenants WHERE id=tenant_users.tenant_id)=?
          AND julianday(json_extract(metadata,'$.invitation_expires_at'))>julianday('now') AND ${activeTenant}`
          )
          .bind(
            input.principalId,
            input.name?.trim() || null,
            JSON.stringify(next),
            now,
            row.id,
            row.tenant_id,
            row.metadata,
            input.verifiedEmail.trim().toLowerCase(),
            input.token,
            row.role,
            row.tenant_name
          ),
        input.db
          .prepare(
            `INSERT INTO membership_audit(id,tenant_id,principal_id,actor_id,action,subject_id,decision,reason,policy_version,correlation_id,evidence_json,created_at)
          SELECT ?,?,?,?,'invitation.accepted',?,'allowed',NULL,?,?,?,? WHERE changes()=1`
          )
          .bind(
            auditId,
            row.tenant_id,
            input.principalId,
            input.principalId,
            row.id,
            input.policyVersion,
            input.correlationId ?? null,
            JSON.stringify({ role: row.role }),
            now
          ),
      ]);
      if (writes.length !== 2 || writes.some((write) => write.success !== true))
        throw new Error("invitation_store_unavailable");
      if (writes[0].meta.changes !== 1 || writes[1].meta.changes !== 1)
        return fail(
          "invitation_changed",
          409,
          "This invitation changed. Review it again before accepting"
        );
    }
    const confirmed = await inspect(input);
    if (
      confirmed.ok === false ||
      !confirmed.accepted ||
      confirmed.auditId !== auditId ||
      confirmed.row.principal_id !== input.principalId ||
      (await hashToken(
        JSON.stringify([
          confirmed.row.id,
          confirmed.row.tenant_id,
          confirmed.row.tenant_name,
          confirmed.row.email.trim().toLowerCase(),
          confirmed.row.role,
          confirmed.tokenHash,
        ])
      )) !== reviewHash
    )
      return fail("invitation_changed", 409, "The accepted membership could not be confirmed");
    return {
      ok: true,
      membership: {
        id: confirmed.row.id,
        tenantId: confirmed.row.tenant_id,
        principalId: input.principalId,
        email: confirmed.row.email.trim().toLowerCase(),
        role: confirmed.row.role,
        status: "active",
      },
      auditId: auditId!,
    };
  } catch {
    return fail(
      "invitation_store_unavailable",
      503,
      "Invitation acceptance could not be confirmed. Review before retrying"
    );
  }
}
