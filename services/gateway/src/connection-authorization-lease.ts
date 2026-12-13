/** A Connect token stays with the browser/broker; only the issuance window is durable here. */
export interface ConnectionAuthorizationOwner {
  id: string;
  version: number;
  tenantId: string;
  workspaceId: string;
  actorId: string;
}
export interface ConnectionAuthorizationLease {
  claimId: string;
  retryAt: string;
}
// Nango documents Connect sessions as valid for 30 minutes. Preserve a five-minute
// margin after uncertain issuance; never immediately mint another token after a lost acknowledgement.
export const UNKNOWN_AUTHORIZATION_WINDOW_MS = 35 * 60_000;
export async function claimConnectionAuthorization(
  db: Pick<D1Database, "prepare">,
  owner: ConnectionAuthorizationOwner,
  now = Date.now()
): Promise<ConnectionAuthorizationLease | null> {
  const timestamp = new Date(now).toISOString(),
    retryAt = new Date(now + UNKNOWN_AUTHORIZATION_WINDOW_MS).toISOString(),
    claimId = crypto.randomUUID();
  const row = await db
    .prepare(
      `INSERT INTO managed_connection_authorizations
 (intent_id,intent_version,tenant_id,workspace_id,owner_actor_id,claim_id,state,expires_at,created_at,updated_at)
 SELECT ?,?,?,?,?,?,'issuing',?,?,? WHERE EXISTS(SELECT 1 FROM managed_connection_intents WHERE id=? AND version=? AND tenant_id=? AND workspace_id=? AND owner_actor_id=? AND enabled=1)
 ON CONFLICT(intent_id,intent_version) DO UPDATE SET claim_id=excluded.claim_id,state='issuing',expires_at=excluded.expires_at,updated_at=excluded.updated_at
 WHERE managed_connection_authorizations.expires_at<=excluded.updated_at AND managed_connection_authorizations.tenant_id=excluded.tenant_id AND managed_connection_authorizations.workspace_id=excluded.workspace_id AND managed_connection_authorizations.owner_actor_id=excluded.owner_actor_id
 RETURNING claim_id,expires_at`
    )
    .bind(
      owner.id,
      owner.version,
      owner.tenantId,
      owner.workspaceId,
      owner.actorId,
      claimId,
      retryAt,
      timestamp,
      timestamp,
      owner.id,
      owner.version,
      owner.tenantId,
      owner.workspaceId,
      owner.actorId
    )
    .first<{ claim_id: string; expires_at: string }>();
  return row ? { claimId: row.claim_id, retryAt: row.expires_at } : null;
}
export async function readConnectionAuthorization(
  db: Pick<D1Database, "prepare">,
  owner: ConnectionAuthorizationOwner
): Promise<{ retryAt: string } | null> {
  const row = await db
    .prepare(
      "SELECT expires_at FROM managed_connection_authorizations WHERE intent_id=? AND intent_version=? AND tenant_id=? AND workspace_id=? AND owner_actor_id=?"
    )
    .bind(owner.id, owner.version, owner.tenantId, owner.workspaceId, owner.actorId)
    .first<{ expires_at: string }>();
  return row ? { retryAt: row.expires_at } : null;
}
export async function confirmConnectionAuthorization(
  db: Pick<D1Database, "prepare">,
  owner: ConnectionAuthorizationOwner,
  lease: ConnectionAuthorizationLease,
  expiresAt: string,
  now = Date.now()
): Promise<boolean> {
  if (!Number.isFinite(Date.parse(expiresAt)) || Date.parse(expiresAt) <= now) return false;
  const row = await db
    .prepare(
      `UPDATE managed_connection_authorizations SET state='issued',expires_at=?,updated_at=?
 WHERE intent_id=? AND intent_version=? AND tenant_id=? AND workspace_id=? AND owner_actor_id=? AND claim_id=? AND state='issuing'
 AND EXISTS(SELECT 1 FROM managed_connection_intents WHERE id=? AND version=? AND tenant_id=? AND workspace_id=? AND owner_actor_id=? AND enabled=1)
 RETURNING claim_id`
    )
    .bind(
      new Date(Date.parse(expiresAt) + 60_000).toISOString(),
      new Date(now).toISOString(),
      owner.id,
      owner.version,
      owner.tenantId,
      owner.workspaceId,
      owner.actorId,
      lease.claimId,
      owner.id,
      owner.version,
      owner.tenantId,
      owner.workspaceId,
      owner.actorId
    )
    .first();
  return Boolean(row);
}
export async function authorizationInProgress(
  db: Pick<D1Database, "prepare">,
  owner: ConnectionAuthorizationOwner
): Promise<Response> {
  const current = await readConnectionAuthorization(db, owner);
  return Response.json(
    {
      error: "connection_authorization_in_progress",
      ...(current ? { retryAt: current.retryAt } : {}),
    },
    { status: 409, headers: { "cache-control": "private, no-store" } }
  );
}
