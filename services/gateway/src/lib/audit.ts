/**
 * Audit Logger — writes structured events to the D1 audit_logs table.
 *
 * Usage from any gateway handler:
 *   import { auditLog } from './lib/audit'
 *   await auditLog(env.DB, { tenantId, userId, action: 'auth.login', resource: 'user:123' })
 *
 * Non-fatal: swallows errors so audit never blocks the hot path.
 */

export interface AuditEntry {
  tenantId: string;
  userId?: string;
  action: string;
  resource?: string;
  detail?: Record<string, any>;
  ipAddress?: string;
}

export async function auditLog(db: D1Database | null, entry: AuditEntry): Promise<void> {
  if (!db) return;

  try {
    await db
      .prepare(
        `INSERT INTO audit_logs (id, tenant_id, user_id, action, resource, detail, ip_address, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`
      )
      .bind(
        crypto.randomUUID(),
        entry.tenantId,
        entry.userId || null,
        entry.action,
        entry.resource || null,
        JSON.stringify(entry.detail || {}),
        entry.ipAddress || null
      )
      .run();
  } catch (err) {
    console.error("[audit] write failed (non-fatal):", err);
  }
}

export function extractClientIp(request: Request): string | undefined {
  return (
    request.headers.get("cf-connecting-ip") ||
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    undefined
  );
}
