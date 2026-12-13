/**
 * Approval token lifecycle.
 *
 * A token is a signed, single-use, expiring statement that a *human with
 * approver authority* approved one specific execution plan under one specific
 * Governance decision. It is bound to the plan hash, so approving a plan and
 * then editing it invalidates the approval.
 */

import type { ActorContext } from "./contracts";
import type { GovernanceDecision, PolicySnapshot } from "./governance";
import { canApprove, isDecisionExpired, hashPolicySnapshot } from "./governance";
import { canonicalize, timingSafeEqual, toHex } from "./canonical-json";

export interface ApprovalTokenClaims {
  readonly v: 1;
  readonly jti: string;
  readonly governanceDecisionId: string;
  readonly executionPlanId: string;
  readonly planHash: string;
  readonly tenantId: string;
  readonly workspaceId: string;
  /** The actor the approval authorizes execution *for*. */
  readonly actorId: string;
  /** The human who approved. May differ from actorId when approving Twin work. */
  readonly approvedBy: string;
  readonly capabilityId: string;
  readonly toolCapabilityId: string;
  readonly connectionId: string;
  readonly issuedAt: string;
  readonly expiresAt: string;
}

export interface ApprovalToken {
  readonly token: string;
  readonly claims: ApprovalTokenClaims;
}

export type ApprovalFailureCode =
  | "decision_not_approval_required"
  | "decision_expired"
  | "policy_changed"
  | "approver_not_authorized"
  | "malformed_token"
  | "bad_signature"
  | "token_expired"
  | "token_replayed"
  | "plan_mismatch"
  | "decision_mismatch"
  | "tenant_mismatch"
  | "workspace_mismatch"
  | "actor_mismatch"
  | "capability_mismatch"
  | "tool_capability_mismatch"
  | "connection_mismatch";

export class ApprovalError extends Error {
  readonly code: ApprovalFailureCode;
  constructor(
    code: ApprovalFailureCode,
    message: string
  ) {
    super(message);
    this.name = "ApprovalError";
    this.code = code;
  }
}

/** Replay prevention. `consume` must return false if the jti was already used. */
export interface ApprovalReplayStore {
  consume(jti: string, expiresAtEpochMs: number): Promise<boolean>;
}

/** In-memory store. Suitable for tests and single-isolate use, not for edge fan-out. */
export class InMemoryReplayStore implements ApprovalReplayStore {
  readonly #seen = new Map<string, number>();

  async consume(jti: string, expiresAtEpochMs: number): Promise<boolean> {
    const now = Date.now();
    for (const [key, expiry] of this.#seen) {
      if (expiry <= now) this.#seen.delete(key);
    }
    if (this.#seen.has(jti)) return false;
    this.#seen.set(jti, expiresAtEpochMs);
    return true;
  }
}

async function hmacKey(secret: string) {
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
}

async function sign(secret: string, payload: string): Promise<string> {
  const key = await hmacKey(secret);
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return toHex(new Uint8Array(signature));
}

function encodeClaims(claims: ApprovalTokenClaims): string {
  return base64UrlEncode(canonicalize(claims));
}

function decodeClaims(encoded: string): ApprovalTokenClaims {
  const parsed: unknown = JSON.parse(base64UrlDecode(encoded));
  if (!parsed || typeof parsed !== "object") {
    throw new ApprovalError("malformed_token", "Approval token claims are not an object");
  }
  const claims = parsed as ApprovalTokenClaims;
  const required: (keyof ApprovalTokenClaims)[] = [
    "jti",
    "governanceDecisionId",
    "executionPlanId",
    "planHash",
    "tenantId",
    "workspaceId",
    "actorId",
    "approvedBy",
    "capabilityId",
    "toolCapabilityId",
    "connectionId",
    "issuedAt",
    "expiresAt",
  ];
  for (const key of required) {
    if (typeof claims[key] !== "string" || claims[key] === "") {
      throw new ApprovalError("malformed_token", `Approval token missing claim ${String(key)}`);
    }
  }
  if (claims.v !== 1) {
    throw new ApprovalError("malformed_token", "Unsupported approval token version");
  }
  return claims;
}

export interface IssueApprovalInput {
  readonly decision: GovernanceDecision;
  readonly approver: ActorContext;
  readonly policy: PolicySnapshot;
  readonly connectionId: string;
  readonly secret: string;
  readonly ttlSeconds?: number;
  readonly now?: Date;
}

/**
 * Issue an approval token. Refuses unless the decision actually asked for
 * approval, is still valid, and the approver is a human with approver authority.
 */
export async function issueApprovalToken(input: IssueApprovalInput): Promise<ApprovalToken> {
  const now = input.now ?? new Date();

  if (input.decision.decision !== "approval_required") {
    throw new ApprovalError(
      "decision_not_approval_required",
      `Governance decision is "${input.decision.decision}"; nothing to approve`
    );
  }
  if (isDecisionExpired(input.decision, now)) {
    throw new ApprovalError("decision_expired", "Governance decision has expired");
  }
  if (input.approver.tenantId !== input.decision.tenantId) {
    throw new ApprovalError("tenant_mismatch", "Approver belongs to a different tenant");
  }
  if (input.approver.workspaceId !== input.decision.workspaceId) {
    throw new ApprovalError("workspace_mismatch", "Approver belongs to a different workspace");
  }
  if (input.policy.tenantId !== input.decision.tenantId ||
      input.policy.id !== input.decision.policySnapshotId ||
      input.decision.policySnapshotHash !== await hashPolicySnapshot(input.policy)) {
    throw new ApprovalError("policy_changed", "Policy changed or legacy decision must be prepared again");
  }
  if (!canApprove(input.approver, input.policy)) {
    throw new ApprovalError(
      "approver_not_authorized",
      "Approver is not a human actor holding an approver role"
    );
  }

  const decisionExpiry = new Date(input.decision.expiresAt ?? now.toISOString()).getTime();
  const requestedExpiry = now.getTime() + (input.ttlSeconds ?? 300) * 1000;

  const claims: ApprovalTokenClaims = {
    v: 1,
    jti: `apt_${crypto.randomUUID()}`,
    governanceDecisionId: input.decision.id,
    executionPlanId: input.decision.executionPlanId,
    planHash: input.decision.planHash,
    tenantId: input.decision.tenantId,
    workspaceId: input.decision.workspaceId,
    actorId: input.decision.actorId,
    approvedBy: input.approver.actorId,
    capabilityId: input.decision.capabilityId,
    toolCapabilityId: input.decision.toolCapabilityId,
    connectionId: input.connectionId,
    issuedAt: now.toISOString(),
    // An approval can never outlive the decision it rests on.
    expiresAt: new Date(Math.min(decisionExpiry, requestedExpiry)).toISOString(),
  };

  const encoded = encodeClaims(claims);
  const signature = await sign(input.secret, encoded);

  return { token: `${encoded}.${signature}`, claims };
}

export interface VerifyApprovalInput {
  /** Trusted runtime check after signature/claims validation, before consuming the token. */
  readonly beforeConsume?: (claims: ApprovalTokenClaims) => Promise<void>;
  readonly token: string;
  readonly secret: string;
  readonly decision: GovernanceDecision;
  readonly planHash: string;
  readonly connectionId: string;
  readonly replayStore: ApprovalReplayStore;
  readonly now?: Date;
}

/**
 * Verify and consume an approval token. Consumption is the last step, so a
 * token rejected for a mismatch is not burned.
 */
export async function verifyApprovalToken(
  input: VerifyApprovalInput
): Promise<ApprovalTokenClaims> {
  const now = input.now ?? new Date();
  const separator = input.token.lastIndexOf(".");
  if (separator <= 0) {
    throw new ApprovalError("malformed_token", "Approval token is not <claims>.<signature>");
  }

  const encoded = input.token.slice(0, separator);
  const signature = input.token.slice(separator + 1);
  const expected = await sign(input.secret, encoded);
  if (!timingSafeEqual(signature, expected)) {
    throw new ApprovalError("bad_signature", "Approval token signature is invalid");
  }

  const claims = decodeClaims(encoded);

  const expiresAt = new Date(claims.expiresAt).getTime();
  if (!Number.isFinite(expiresAt) || !Number.isFinite(now.getTime()) || expiresAt <= now.getTime()) {
    throw new ApprovalError("token_expired", "Approval token has expired");
  }
  if (claims.governanceDecisionId !== input.decision.id) {
    throw new ApprovalError("decision_mismatch", "Approval token is for a different decision");
  }
  if (claims.executionPlanId !== input.decision.executionPlanId) {
    throw new ApprovalError("plan_mismatch", "Approval token is for a different execution plan");
  }
  if (claims.planHash !== input.planHash || claims.planHash !== input.decision.planHash) {
    throw new ApprovalError("plan_mismatch", "Execution plan changed after approval");
  }
  if (claims.tenantId !== input.decision.tenantId) {
    throw new ApprovalError("tenant_mismatch", "Approval token tenant mismatch");
  }
  if (claims.workspaceId !== input.decision.workspaceId) {
    throw new ApprovalError("workspace_mismatch", "Approval token workspace mismatch");
  }
  if (claims.actorId !== input.decision.actorId) {
    throw new ApprovalError("actor_mismatch", "Approval token actor mismatch");
  }
  if (claims.capabilityId !== input.decision.capabilityId) {
    throw new ApprovalError("capability_mismatch", "Approval token capability mismatch");
  }
  if (claims.toolCapabilityId !== input.decision.toolCapabilityId) {
    throw new ApprovalError("tool_capability_mismatch", "Approval token tool capability mismatch");
  }
  if (claims.connectionId !== input.connectionId) {
    throw new ApprovalError("connection_mismatch", "Approval token connection mismatch");
  }

  await input.beforeConsume?.(claims);
  // Fresh service checks may take time; a token may expire while they run.
  if (expiresAt <= (input.now ?? new Date()).getTime()) {
    throw new ApprovalError("token_expired", "Approval token expired during authority verification");
  }

  const consumed = await input.replayStore.consume(
    claims.jti,
    new Date(claims.expiresAt).getTime()
  );
  if (!consumed) {
    throw new ApprovalError("token_replayed", "Approval token has already been used");
  }

  return claims;
}

function base64UrlEncode(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlDecode(value: string): string {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(padded.padEnd(Math.ceil(padded.length / 4) * 4, "="));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}
