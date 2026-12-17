/**
 * One-time membership recovery, authorized by an approval signed offline.
 *
 * For tenants whose only owners hold credentials that can no longer sign in (Descope-era
 * principals), no one can send an ordinary invitation. This route lets the holder of an
 * offline Ed25519 key approve one exact recovery: these tenants, this principal and verified
 * email, these roles, this operation id, until this time. Only the public key is configured
 * (`MEMBERSHIP_RECOVERY_PUBLIC_KEY`); without it the route does not exist.
 *
 * Authority is two independent proofs: the signature (possession of the offline key) and the
 * caller's own verified One Auth credential, which must be the approved principal and email.
 * Gateway assertions and headers cannot supply either.
 *
 * The effect is limited to *invited* memberships, written atomically with their audit and read
 * back. Existing memberships, including the legacy owners', are never changed. A membership
 * becomes active only through the ordinary verified-email invitation accept. Ids derive from
 * the operation id, so a replay of the same approval returns the recorded result and any other
 * use of that operation id is refused.
 */
import { neonAuthBaseUrlFromEnv, verifyNeonAuthJwt } from "@spineworkspace/types";
import type { AuthorityEnv } from "./authority";

export const RECOVERY_SCHEMA = "spineworkspace/membership-recovery/v1";
export const RECOVERY_ACTION = "invite_recovered_member";
const MAX_BODY_BYTES = 16 * 1024;
const MAX_APPROVAL_HOURS = 24;
const CLOCK_SKEW_MS = 5 * 60 * 1000;
const INVITATION_DAYS = 7;
const ROLES = new Set(["owner", "admin", "member"]);
const ID = /^[A-Za-z0-9][A-Za-z0-9:._@-]{0,199}$/;
const OPERATION_ID = /^rec_[a-z0-9-]{8,64}$/;
const EMAIL = /^[^\s@]{1,128}@[^\s@]{1,128}\.[^\s@]{1,63}$/;

export interface RecoveryEnv extends AuthorityEnv {
  /** base64url raw Ed25519 public key. Unset: recovery is disabled and the route answers 404. */
  MEMBERSHIP_RECOVERY_PUBLIC_KEY?: string;
}

export interface RecoveryGrant {
  tenantId: string;
  role: "owner" | "admin" | "member";
}
export interface LegacyOwnerEvidence {
  tenantId: string;
  principalId: string;
  reason: string;
}
export interface RecoveryApproval {
  schema: typeof RECOVERY_SCHEMA;
  action: typeof RECOVERY_ACTION;
  operationId: string;
  principalId: string;
  email: string;
  grants: RecoveryGrant[];
  legacyOwners: LegacyOwnerEvidence[];
  approvedBy: string;
  issuedAt: string;
  expiresAt: string;
}

const reply = (value: unknown, status = 200) =>
  Response.json(value, {
    status,
    headers: { "cache-control": "private, no-store", "referrer-policy": "no-referrer" },
  });

export function base64UrlDecode(value: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const padded = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
    return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

const isText = (value: unknown, max: number): value is string =>
  typeof value === "string" && value.trim().length > 0 && value.length <= max;
const exactKeys = (value: Record<string, unknown>, keys: string[]) =>
  Object.keys(value).sort().join() === [...keys].sort().join();
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

/** Strict parse: unknown keys, duplicates or loose values reject the whole approval. */
export function parseRecoveryApproval(value: unknown, now = Date.now()): RecoveryApproval | string {
  if (!record(value)) return "recovery_approval_invalid";
  const keys = ["schema", "action", "operationId", "principalId", "email", "grants", "legacyOwners", "approvedBy", "issuedAt", "expiresAt"];
  if (!exactKeys(value, keys)) return "recovery_approval_invalid";
  const { schema, action, operationId, principalId, email, grants, legacyOwners, approvedBy, issuedAt, expiresAt } = value;
  if (schema !== RECOVERY_SCHEMA || action !== RECOVERY_ACTION) return "recovery_approval_invalid";
  if (typeof operationId !== "string" || !OPERATION_ID.test(operationId)) return "recovery_approval_invalid";
  if (typeof principalId !== "string" || !ID.test(principalId)) return "recovery_approval_invalid";
  if (typeof email !== "string" || email !== email.trim().toLowerCase() || !EMAIL.test(email))
    return "recovery_approval_invalid";
  if (!isText(approvedBy, 200)) return "recovery_approval_invalid";
  if (!Array.isArray(grants) || grants.length < 1 || grants.length > 5) return "recovery_approval_invalid";
  if (!Array.isArray(legacyOwners) || legacyOwners.length !== grants.length) return "recovery_approval_invalid";
  const tenants = new Set<string>();
  for (const grant of grants) {
    if (!record(grant) || !exactKeys(grant, ["tenantId", "role"])) return "recovery_approval_invalid";
    if (typeof grant.tenantId !== "string" || !ID.test(grant.tenantId) || tenants.has(grant.tenantId))
      return "recovery_approval_invalid";
    if (typeof grant.role !== "string" || !ROLES.has(grant.role)) return "recovery_approval_invalid";
    tenants.add(grant.tenantId);
  }
  const evidenced = new Set<string>();
  for (const owner of legacyOwners) {
    if (!record(owner) || !exactKeys(owner, ["tenantId", "principalId", "reason"])) return "recovery_approval_invalid";
    if (typeof owner.tenantId !== "string" || !tenants.has(owner.tenantId) || evidenced.has(owner.tenantId))
      return "recovery_approval_invalid";
    if (typeof owner.principalId !== "string" || !ID.test(owner.principalId) || owner.principalId === principalId)
      return "recovery_approval_invalid";
    if (!isText(owner.reason, 500)) return "recovery_approval_invalid";
    evidenced.add(owner.tenantId);
  }
  if (typeof issuedAt !== "string" || typeof expiresAt !== "string") return "recovery_approval_invalid";
  const issued = Date.parse(issuedAt),
    expires = Date.parse(expiresAt);
  if (!Number.isFinite(issued) || !Number.isFinite(expires) || expires <= issued) return "recovery_approval_invalid";
  if (expires - issued > MAX_APPROVAL_HOURS * 3600 * 1000) return "recovery_approval_invalid";
  if (issued > now + CLOCK_SKEW_MS) return "recovery_approval_invalid";
  if (expires <= now) return "recovery_approval_expired";
  return value as unknown as RecoveryApproval;
}

/** The public key fingerprint recorded as the recovery actor. */
export async function recoveryKeyFingerprint(rawPublicKey: Uint8Array): Promise<string> {
  return (await sha256Hex(rawPublicKey)).slice(0, 16);
}

async function verifySignature(rawPublicKey: Uint8Array, signature: Uint8Array, message: Uint8Array) {
  try {
    const key = await crypto.subtle.importKey("raw", rawPublicKey, { name: "Ed25519" }, false, ["verify"]);
    return await crypto.subtle.verify({ name: "Ed25519" }, key, signature, message);
  } catch {
    return false;
  }
}

const membershipIdFor = (tenantId: string, operationId: string) => `mem:${tenantId}:recovery:${operationId}`;
const placeholderPrincipalFor = (operationId: string) => `recovery:${operationId}`;

type MembershipRow = {
  id: string;
  tenant_id: string;
  email: string;
  role: string;
  status: string;
  metadata: string;
};

function recoveryOf(row: MembershipRow): { operationId?: unknown; approvalHash?: unknown } | null {
  try {
    const metadata = JSON.parse(row.metadata) as Record<string, unknown>;
    return record(metadata.recovery) ? metadata.recovery : null;
  } catch {
    return null;
  }
}

/** Results in the approval's grant order. */
const inGrantOrder = (rows: MembershipRow[], ids: string[]) =>
  [...rows].sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));

function invitationOf(row: MembershipRow, tenantName: string | null) {
  let token: string | null = null,
    expiresAt: string | null = null;
  try {
    const metadata = JSON.parse(row.metadata) as Record<string, unknown>;
    if (row.status === "invited" && typeof metadata.invitation_token === "string") token = metadata.invitation_token;
    if (typeof metadata.invitation_expires_at === "string") expiresAt = metadata.invitation_expires_at;
  } catch {
    // An unreadable row is reported without a token.
  }
  return { membershipId: row.id, tenantId: row.tenant_id, tenantName, role: row.role, status: row.status, token, expiresAt };
}

export async function handleMembershipRecovery(request: Request, env: RecoveryEnv): Promise<Response> {
  const url = new URL(request.url);
  const configuredKey = env.MEMBERSHIP_RECOVERY_PUBLIC_KEY?.trim();
  if (!configuredKey || url.pathname !== "/v1/recovery/memberships" || url.search)
    return reply({ error: "not_found" }, 404);
  if (request.method !== "POST") return reply({ error: "method_not_allowed" }, 405);
  const publicKey = base64UrlDecode(configuredKey);
  if (!publicKey || publicKey.length !== 32) return reply({ error: "recovery_not_configured" }, 503);

  // The caller's own issuer credential. A service assertion cannot stand in for it.
  const base = neonAuthBaseUrlFromEnv(env),
    bearer = request.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!base) return reply({ error: "identity_not_configured" }, 503);
  if (!bearer || request.headers.has("x-iw-gateway-assertion")) return reply({ error: "unauthenticated" }, 401);
  const claims = await verifyNeonAuthJwt(bearer, base).catch(() => null);
  if (!claims?.sub) return reply({ error: "unauthenticated" }, 401);
  if (!claims.email || claims.emailVerified !== true) return reply({ error: "verified_email_required" }, 403);

  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) return reply({ error: "request_too_large" }, 413);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return reply({ error: "recovery_approval_invalid" }, 400);
  }
  if (!record(body) || !exactKeys(body, ["approval", "signature"]) || typeof body.approval !== "string" || typeof body.signature !== "string")
    return reply({ error: "recovery_approval_invalid" }, 400);
  const message = base64UrlDecode(body.approval),
    signature = base64UrlDecode(body.signature);
  if (!message || !signature || signature.length !== 64) return reply({ error: "recovery_approval_invalid" }, 400);
  if (!(await verifySignature(publicKey, signature, message))) return reply({ error: "recovery_approval_rejected" }, 403);

  // The signature covers the exact bytes; refuse anything that is not clean UTF-8 JSON.
  let document: unknown;
  try {
    const decoded = new TextDecoder().decode(message),
      reencoded = new TextEncoder().encode(decoded);
    if (reencoded.length !== message.length || reencoded.some((byte, index) => byte !== message[index]))
      return reply({ error: "recovery_approval_invalid" }, 400);
    document = JSON.parse(decoded);
  } catch {
    return reply({ error: "recovery_approval_invalid" }, 400);
  }
  const approval = parseRecoveryApproval(document);
  if (typeof approval === "string")
    return reply({ error: approval }, approval === "recovery_approval_expired" ? 410 : 400);
  if (approval.principalId !== claims.sub || approval.email !== claims.email.trim().toLowerCase())
    return reply({ error: "recovery_identity_mismatch" }, 403);

  const approvalHash = await sha256Hex(message),
    keyFingerprint = await recoveryKeyFingerprint(publicKey),
    policyVersion = env.MEMBERSHIP_POLICY_VERSION?.trim() || "membership.v1";
  const ids = approval.grants.map((grant) => membershipIdFor(grant.tenantId, approval.operationId));

  try {
    const tenantNames = new Map<string, string | null>();
    for (const grant of approval.grants) {
      const tenant = await env.DB.prepare("SELECT name, status FROM tenants WHERE id = ?")
        .bind(grant.tenantId)
        .first<{ name: string | null; status: string | null }>();
      tenantNames.set(grant.tenantId, tenant?.name ?? null);
      if (!tenant || (tenant.status ?? "active").toLowerCase() !== "active")
        return reply({ error: "recovery_tenant_unavailable", tenantId: grant.tenantId }, 409);
    }

    // Replay: the same signed approval returns what it recorded; anything else is refused.
    const recorded = await env.DB.prepare(
      `SELECT id, tenant_id, email, role, status, metadata FROM tenant_users
        WHERE id IN (${ids.map(() => "?").join(",")}) OR principal_id = ?`
    )
      .bind(...ids, placeholderPrincipalFor(approval.operationId))
      .all<MembershipRow>();
    if (recorded.success !== true || !Array.isArray(recorded.results)) throw new Error("recovery_store_unavailable");
    if (recorded.results.length > 0) {
      const same =
        recorded.results.length === ids.length &&
        recorded.results.every((row) => {
          const recovery = recoveryOf(row);
          return ids.includes(row.id) && recovery?.operationId === approval.operationId && recovery.approvalHash === approvalHash;
        });
      if (!same) return reply({ error: "recovery_operation_conflict" }, 409);
      return reply({
        ok: true,
        replayed: true,
        operationId: approval.operationId,
        invitations: inGrantOrder(recorded.results, ids).map((row) => invitationOf(row, tenantNames.get(row.tenant_id) ?? null)),
      });
    }

    for (const [index, grant] of approval.grants.entries()) {
      const member = await env.DB.prepare(
        "SELECT id FROM tenant_users WHERE tenant_id = ? AND principal_id = ? AND lower(COALESCE(status,'active')) = 'active'"
      )
        .bind(grant.tenantId, approval.principalId)
        .first();
      if (member) return reply({ error: "recovery_already_member", tenantId: grant.tenantId }, 409);
      const legacy = approval.legacyOwners.find((owner) => owner.tenantId === grant.tenantId)!;
      const owner = await env.DB.prepare(
        "SELECT id FROM tenant_users WHERE tenant_id = ? AND principal_id = ? AND lower(role) = 'owner' AND lower(COALESCE(status,'active')) = 'active'"
      )
        .bind(grant.tenantId, legacy.principalId)
        .first();
      if (!owner) return reply({ error: "recovery_evidence_mismatch", tenantId: grant.tenantId, index }, 409);
    }

    const now = new Date().toISOString(),
      invitationExpiresAt = new Date(Date.now() + INVITATION_DAYS * 24 * 3600 * 1000).toISOString();
    const statements: D1PreparedStatement[] = [],
      audits: { membershipId: string; auditId: string; tenantId: string }[] = [];
    for (const grant of approval.grants) {
      const membershipId = membershipIdFor(grant.tenantId, approval.operationId),
        auditId = `aud_${(await sha256Hex(new TextEncoder().encode(`${approval.operationId}\n${grant.tenantId}`))).slice(0, 32)}`,
        token = crypto.randomUUID(),
        tokenHash = await sha256Hex(new TextEncoder().encode(token)),
        legacy = approval.legacyOwners.find((owner) => owner.tenantId === grant.tenantId)!;
      const metadata = JSON.stringify({
        invitation_token: token,
        invitation_expires_at: invitationExpiresAt,
        recovery: { operationId: approval.operationId, approvalHash, keyFingerprint },
      });
      statements.push(
        env.DB.prepare(
          `INSERT INTO tenant_users (id, tenant_id, principal_id, email, name, role, status, metadata, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 'invited', ?, ?, ?)`
        ).bind(
          membershipId,
          grant.tenantId,
          placeholderPrincipalFor(approval.operationId),
          approval.email,
          approval.email.split("@")[0] || "member",
          grant.role,
          metadata,
          now,
          now
        ),
        env.DB.prepare(
          `INSERT INTO membership_audit
             (id, tenant_id, principal_id, actor_id, action, subject_id, decision, reason,
              policy_version, correlation_id, evidence_json, created_at)
           SELECT ?, ?, ?, ?, 'membership.recovery_invited', ?, 'allowed', 'signed_recovery_approval', ?, ?, ?, ?
           WHERE changes() = 1`
        ).bind(
          auditId,
          grant.tenantId,
          approval.principalId,
          `recovery-key:${keyFingerprint}`,
          membershipId,
          policyVersion,
          approval.operationId,
          JSON.stringify({
            operationId: approval.operationId,
            approvalHash,
            keyFingerprint,
            approvedBy: approval.approvedBy,
            role: grant.role,
            email: approval.email,
            legacyOwner: { principalId: legacy.principalId, reason: legacy.reason },
            issuedAt: approval.issuedAt,
            expiresAt: approval.expiresAt,
            invitationExpiresAt,
            tokenHash,
          }),
          now
        )
      );
      audits.push({ membershipId, auditId, tenantId: grant.tenantId });
    }

    let writes: D1Result[];
    try {
      writes = await env.DB.batch(statements);
    } catch {
      // The batch is one transaction, so nothing was written. A concurrent use of the same
      // operation id loses on the primary keys: report that as a conflict, anything else as
      // unconfirmed.
      const raced = await env.DB.prepare(
        `SELECT COUNT(*) AS n FROM tenant_users WHERE id IN (${ids.map(() => "?").join(",")})`
      )
        .bind(...ids)
        .first<{ n: number }>()
        .catch(() => null);
      return raced && Number(raced.n) > 0
        ? reply({ error: "recovery_operation_conflict" }, 409)
        : reply({ error: "recovery_unconfirmed" }, 503);
    }
    if (
      writes.length !== statements.length ||
      writes.some((write) => write.success !== true || write.meta.changes !== 1)
    )
      return reply({ error: "recovery_unconfirmed" }, 503);

    const confirmed = await env.DB.prepare(
      `SELECT u.id, u.tenant_id, u.email, u.role, u.status, u.metadata FROM tenant_users u
         JOIN membership_audit a ON a.subject_id = u.id AND a.tenant_id = u.tenant_id
        WHERE u.id IN (${ids.map(() => "?").join(",")}) AND u.status = 'invited'
          AND a.action = 'membership.recovery_invited' AND a.id IN (${audits.map(() => "?").join(",")})`
    )
      .bind(...ids, ...audits.map((audit) => audit.auditId))
      .all<MembershipRow>();
    if (confirmed.success !== true || !Array.isArray(confirmed.results) || confirmed.results.length !== ids.length)
      return reply({ error: "recovery_unconfirmed" }, 503);
    return reply(
      {
        ok: true,
        replayed: false,
        operationId: approval.operationId,
        invitations: inGrantOrder(confirmed.results, ids).map((row) => invitationOf(row, tenantNames.get(row.tenant_id) ?? null)),
      },
      201
    );
  } catch {
    return reply({ error: "recovery_store_unavailable" }, 503);
  }
}
