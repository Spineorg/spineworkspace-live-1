/**
 * Cross-application handoff: one short-lived, audience-bound, single-use reference.
 *
 * The problem it solves is narrow. Each application holds its own session cookie, and `packages/session` binds that
 * cookie to the credential's SHA-256 - so a destination cannot validate a session minted elsewhere unless it can obtain
 * a credential the Gateway will accept. This contract therefore does NOT sign a credential and does NOT invent an
 * authority: it carries a reference that the destination redeems once, server-side, and the credential itself travels
 * only through the provider's supported mechanism.
 *
 * Deliberate properties:
 *   - audience is the exact destination origin, compared as an exact string, never a suffix or a wildcard;
 *   - lifetime is capped at 60 seconds AND at the credential's own expiry, whichever comes first;
 *   - the reference is bound to the credential it was minted under, so a cookie carrying a different credential cannot
 *     be redeemed even with a valid reference;
 *   - redemption is atomic single-use: the store deletes and returns in one statement, so two concurrent redemptions
 *     cannot both succeed;
 *   - redemption re-validates membership and entitlement against a trusted authority, and an authority that cannot
 *     answer is a refusal, not a pass;
 *   - the reference is opaque random data, carries no bearer, and is worthless without the store and that
 *     revalidation;
 *   - anything that cannot be verified fails closed.
 */

export const HANDOFF_TTL_SECONDS = 60;

export type HandoffSubject = "human";

/** Why membership or entitlement could not be affirmed at redemption. */
export type HandoffRevalidationFailure =
  | "revoked-membership"
  | "missing-entitlement"
  | "credential-invalid"
  | "unavailable";

export type HandoffErrorReason =
  | "not-found"
  | "expired"
  | "wrong-audience"
  | "wrong-tenant"
  | "credential-expired"
  | "non-human"
  | "credential-binding-mismatch"
  | HandoffRevalidationFailure
  | "invalid";

export interface HandoffRecord {
  /** Opaque, unguessable reference. Never the credential. */
  id: string;
  /** Gateway-verified human actor. */
  actorId: string;
  /** Verified membership; never browser-selected. */
  tenantId: string;
  workspaceId: string;
  /** Exact destination origin, e.g. https://cs.spineworkspace.com */
  audience: string;
  /** SHA-256 (hex) of the credential this reference was minted under. */
  credentialBinding: string;
  issuedAt: number;
  expiresAt: number;
  /** Epoch seconds of the credential this handoff was issued under; redemption cannot outlive it. */
  credentialExpiresAt: number;
  subject: HandoffSubject;
}

export class HandoffError extends Error {
  constructor(readonly reason: HandoffErrorReason) {
    super(`handoff ${reason}`);
    this.name = "HandoffError";
  }
}

/** Atomic single-use store. `redeem` must delete-and-return in one operation. */
export interface HandoffStore {
  issue(record: HandoffRecord): Promise<void>;
  redeem(id: string, now: number): Promise<HandoffRecord | null>;
  /** Remove references that can no longer be redeemed. Returns the row count. */
  purgeExpired?(now: number): Promise<number>;
}

/** The trusted authority's answer at redemption. A throw is treated as `unavailable`. */
export interface HandoffRevalidation {
  ok: boolean;
  reason?: HandoffRevalidationFailure;
}

export type HandoffRevalidator = (record: HandoffRecord) => Promise<HandoffRevalidation>;

export interface IssueHandoffInput {
  actorId: string;
  tenantId: string;
  workspaceId: string;
  audience: string;
  /** SHA-256 (hex) of the credential the reference is bound to. */
  credentialBinding: string;
  credentialExpiresAt: number;
  now?: number;
  subject?: string;
  id?: string;
}

export interface RedeemHandoffInput {
  id: string;
  /** The destination's own origin. Must equal the issued audience. */
  audience: string;
  /** SHA-256 (hex) of the credential the destination holds. Must equal the issued binding. */
  credentialBinding: string;
  /** The destination's own verified tenant. A different tenant is a cross-tenant attempt. */
  tenantId: string;
  now?: number;
  /** Membership and entitlement check against the trusted authority. Required. */
  revalidate: HandoffRevalidator;
}

const ALLOWED_AUDIENCE = /^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.spineworkspace\.com$/;
const CREDENTIAL_BINDING = /^[0-9a-f]{64}$/;

function normalizeBinding(value: string | undefined): string {
  const binding = (value ?? "").trim().toLowerCase();
  return CREDENTIAL_BINDING.test(binding) ? binding : "";
}

/**
 * Build a handoff record. It refuses a non-https or non-estate audience, a non-human subject, an unknown tenant, a
 * malformed credential binding and an already-expired credential - each before anything is stored.
 */
export function createHandoff(input: IssueHandoffInput): HandoffRecord {
  const now = input.now ?? Math.floor(Date.now() / 1000);
  const subject = (input.subject ?? "human").toLowerCase();
  if (subject !== "human") throw new HandoffError("non-human");
  if (!input.actorId || !input.tenantId || !input.workspaceId) throw new HandoffError("invalid");
  if (!ALLOWED_AUDIENCE.test(input.audience)) throw new HandoffError("wrong-audience");
  const credentialBinding = normalizeBinding(input.credentialBinding);
  if (!credentialBinding) throw new HandoffError("invalid");
  if (input.credentialExpiresAt <= now) throw new HandoffError("credential-expired");
  const expiresAt = Math.min(now + HANDOFF_TTL_SECONDS, input.credentialExpiresAt);
  return {
    id: input.id ?? opaqueId(),
    actorId: input.actorId,
    tenantId: input.tenantId,
    workspaceId: input.workspaceId,
    audience: input.audience,
    credentialBinding,
    issuedAt: now,
    expiresAt,
    credentialExpiresAt: input.credentialExpiresAt,
    subject: "human",
  };
}

function opaqueId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Redeem a reference exactly once, for exactly one audience, credential and tenant.
 *
 * The store is the only thing that can say "this was unused"; the checks here are the ones the store cannot make. The
 * reference is consumed before revalidation runs, so a failed or unavailable authority burns it: a caller that cannot
 * prove membership must start a new handoff, never retry this one.
 */
export async function redeemHandoff(
  store: HandoffStore,
  input: RedeemHandoffInput,
): Promise<HandoffRecord> {
  const now = input.now ?? Math.floor(Date.now() / 1000);
  const record = await store.redeem(input.id, now);
  if (!record) throw new HandoffError("not-found");
  if (record.audience !== input.audience) throw new HandoffError("wrong-audience");
  if (record.expiresAt <= now) throw new HandoffError("expired");
  if (record.credentialExpiresAt <= now) throw new HandoffError("credential-expired");
  if (record.subject !== "human") throw new HandoffError("non-human");
  if (record.tenantId !== input.tenantId) throw new HandoffError("wrong-tenant");
  const presented = normalizeBinding(input.credentialBinding);
  if (!presented || presented !== record.credentialBinding) {
    throw new HandoffError("credential-binding-mismatch");
  }
  let revalidation: HandoffRevalidation;
  try {
    revalidation = await input.revalidate(record);
  } catch {
    // An authority that cannot answer has not authorised anything.
    throw new HandoffError("unavailable");
  }
  if (!revalidation?.ok) throw new HandoffError(revalidation?.reason ?? "unavailable");
  return record;
}

interface D1Statement {
  bind(...values: unknown[]): D1Statement;
  run(): Promise<{ meta?: { changes?: number } }>;
  first<T>(): Promise<T | null>;
}

/**
 * D1-backed store. `DELETE ... RETURNING` is one statement, so two concurrent redemptions of the same reference cannot
 * both receive a row: the second sees none. No new infrastructure - handoffs live in the operational D1 the estate
 * already runs.
 */
export function d1HandoffStore(db: { prepare(sql: string): D1Statement }): HandoffStore {
  return {
    async issue(record) {
      await db
        .prepare(
          `INSERT INTO auth_handoffs
             (id, actor_id, tenant_id, workspace_id, audience, credential_binding,
              issued_at, expires_at, credential_expires_at, subject)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(record.id, record.actorId, record.tenantId, record.workspaceId, record.audience,
              record.credentialBinding, record.issuedAt, record.expiresAt, record.credentialExpiresAt, record.subject)
        .run();
    },
    async purgeExpired(now) {
      const result = await db
        .prepare(`DELETE FROM auth_handoffs WHERE expires_at <= ?`)
        .bind(now)
        .run();
      return Number(result.meta?.changes ?? 0);
    },
    async redeem(id, now) {
      const row = await db
        .prepare(
          `DELETE FROM auth_handoffs
            WHERE id = ? AND expires_at > ?
        RETURNING id, actor_id, tenant_id, workspace_id, audience, credential_binding,
                  issued_at, expires_at, credential_expires_at, subject`,
        )
        .bind(id, now)
        .first<{ id: string; actor_id: string; tenant_id: string; workspace_id: string; audience: string;
                  credential_binding: string; issued_at: number; expires_at: number;
                  credential_expires_at: number; subject: HandoffSubject }>();
      if (!row) return null;
      return {
        id: row.id, actorId: row.actor_id, tenantId: row.tenant_id, workspaceId: row.workspace_id,
        audience: row.audience, credentialBinding: row.credential_binding, issuedAt: row.issued_at,
        expiresAt: row.expires_at, credentialExpiresAt: row.credential_expires_at, subject: row.subject,
      };
    },
  };
}

/** In-memory store for tests and local runs. Deletes on redeem, so replay behaves exactly like D1. */
export function memoryHandoffStore(): HandoffStore & { size(): number } {
  const records = new Map<string, HandoffRecord>();
  return {
    async issue(record) { records.set(record.id, record); },
    async redeem(id, now) {
      const record = records.get(id);
      if (!record) return null;
      records.delete(id);
      return record.expiresAt > now ? record : null;
    },
    async purgeExpired(now) {
      let removed = 0;
      for (const [id, record] of records) {
        if (record.expiresAt <= now) { records.delete(id); removed++; }
      }
      return removed;
    },
    size() { return records.size; },
  };
}
