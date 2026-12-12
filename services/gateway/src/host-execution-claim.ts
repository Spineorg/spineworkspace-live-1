/** Durable claim ownership at the external host boundary. */
export interface HostClaimActor {
  tenantId: string;
  userId: string;
  hostAdapter?: string;
}

export function hostClaimOwner(actor: HostClaimActor): string {
  return `host:${actor.userId}`;
}

export async function activeHostExecutor(db: D1Database, actor: HostClaimActor): Promise<boolean> {
  if (!actor.hostAdapter?.trim() || !actor.userId?.trim()) return false;
  const row = await db
    .prepare(
      `SELECT status FROM tenant_integrations
    WHERE tenant_id = ? AND provider_config_key = ?`
    )
    .bind(actor.tenantId, actor.hostAdapter)
    .first<{ status: string }>();
  return Boolean(
    row &&
    typeof row.status === "string" &&
    ["active", "connected"].includes(row.status.toLowerCase())
  );
}

export async function claimHostExecution(
  db: D1Database,
  actor: HostClaimActor,
  packageId: string,
  now = new Date()
): Promise<
  { ok: true; claimedAt: string } | { ok: false; status: 403 | 404 | 409; error: string }
> {
  if (!actor.hostAdapter?.trim())
    return { ok: false, status: 403, error: "bound_host_executor_required" };
  const pkg = await db
    .prepare(
      `SELECT state, adapter_target, expires_at FROM handoff_packages
    WHERE package_id = ? AND tenant_id = ?`
    )
    .bind(packageId, actor.tenantId)
    .first<{ state: string; adapter_target: string; expires_at: string }>();
  if (!pkg) return { ok: false, status: 404, error: "handoff_not_found" };
  if (pkg.adapter_target !== `host:${actor.hostAdapter}`)
    return { ok: false, status: 403, error: "host_executor_mismatch" };
  if (pkg.state !== "APPROVED") return { ok: false, status: 409, error: "handoff_not_claimable" };
  const expiry = Date.parse(pkg.expires_at);
  if (!Number.isFinite(expiry) || expiry <= now.getTime())
    return { ok: false, status: 409, error: "handoff_expired" };
  if (!(await activeHostExecutor(db, actor)))
    return { ok: false, status: 403, error: "host_executor_not_connected" };

  const claimedAt = now.toISOString();
  // Both statements run in one D1 transaction. Only the winning compare-and-set
  // adds an owner log; a concurrent claimant never acquires execution authority.
  const result = await db.batch([
    db
      .prepare(
        `UPDATE handoff_packages SET state = 'EXECUTING', updated_at = ?
      WHERE package_id = ? AND tenant_id = ? AND state = 'APPROVED' AND adapter_target = ?
        AND expires_at = ? AND julianday(expires_at) > julianday(?)
        AND EXISTS (SELECT 1 FROM tenant_integrations WHERE tenant_id = ? AND provider_config_key = ?
          AND lower(status) IN ('active','connected'))`
      )
      .bind(
        claimedAt,
        packageId,
        actor.tenantId,
        pkg.adapter_target,
        pkg.expires_at,
        claimedAt,
        actor.tenantId,
        actor.hostAdapter
      ),
    db
      .prepare(
        `INSERT INTO handoff_state_log (id, package_id, from_state, to_state, actor, reason, occurred_at)
      SELECT ?, ?, 'APPROVED', 'EXECUTING', ?, 'host claimed package for execution', ? WHERE changes() = 1`
      )
      .bind(crypto.randomUUID(), packageId, hostClaimOwner(actor), claimedAt),
  ]);
  if (result[0]?.meta?.changes !== 1)
    return { ok: false, status: 409, error: "handoff_claim_conflict" };
  return { ok: true, claimedAt };
}

/** A bearer from the same host is insufficient: the claimant principal owns the result. */
export async function ownedHostClaim(
  db: D1Database,
  actor: HostClaimActor,
  pkg: { package_id: string; adapter_target?: string }
): Promise<{ occurred_at: string } | null> {
  if (
    !actor.hostAdapter ||
    pkg.adapter_target !== `host:${actor.hostAdapter}` ||
    !(await activeHostExecutor(db, actor))
  )
    return null;
  const row = await db
    .prepare(
      `SELECT l.actor, l.occurred_at FROM handoff_state_log l
    JOIN handoff_packages p ON p.package_id = l.package_id
    WHERE l.package_id = ? AND p.tenant_id = ? AND p.adapter_target = ? AND l.to_state = 'EXECUTING'
    ORDER BY l.occurred_at DESC, l.id DESC LIMIT 1`
    )
    .bind(pkg.package_id, actor.tenantId, `host:${actor.hostAdapter}`)
    .first<{ actor: string; occurred_at: string }>();
  if (!row || row.actor !== hostClaimOwner(actor) || !Number.isFinite(Date.parse(row.occurred_at)))
    return null;
  return { occurred_at: row.occurred_at };
}
