/** Durable subscriber delivery claims. A transport acknowledgement is not a canonical outcome. */
export class SignalDeliveryStore {
  constructor(private db: D1Database) {}
  async claim(
    tenant: string,
    subscription: string,
    signal: string,
    endpoint: string
  ): Promise<string | null> {
    await this.db
      .prepare(
        `INSERT INTO signal_deliveries (tenant_id, subscription_id, signal_id, endpoint)
      VALUES (?, ?, ?, ?) ON CONFLICT(tenant_id, subscription_id, signal_id) DO NOTHING`
      )
      .bind(tenant, subscription, signal, endpoint)
      .run();
    const state = await this.db
      .prepare(
        `SELECT delivered_at FROM signal_deliveries
      WHERE tenant_id = ? AND subscription_id = ? AND signal_id = ?`
      )
      .bind(tenant, subscription, signal)
      .first<{ delivered_at: number | null }>();
    if (state?.delivered_at != null) return null;
    const token = crypto.randomUUID(),
      now = Date.now();
    const result = await this.db
      .prepare(
        `UPDATE signal_deliveries
      SET claim_token = ?, lease_expires_at = ?, attempt_count = attempt_count + 1, endpoint = ?
      WHERE tenant_id = ? AND subscription_id = ? AND signal_id = ? AND delivered_at IS NULL
        AND (claim_token IS NULL OR lease_expires_at <= ?)`
      )
      .bind(token, now + 60000, endpoint, tenant, subscription, signal, now)
      .run();
    if (result.meta.changes !== 1) throw new Error("Subscriber delivery is already in progress");
    return token;
  }
  async acknowledge(
    tenant: string,
    subscription: string,
    signal: string,
    token: string
  ): Promise<void> {
    const results = await this.db.batch([
      this.db
        .prepare(
          `UPDATE signal_subscriptions
        SET total_processed = total_processed + 1, last_signal_id = ?, last_processed_at = ?, updated_at = ?
        WHERE tenant_id = ? AND id = ? AND EXISTS (
          SELECT 1 FROM signal_deliveries WHERE tenant_id = ? AND subscription_id = ? AND signal_id = ?
          AND claim_token = ? AND delivered_at IS NULL)`
        )
        .bind(
          signal,
          Date.now(),
          Date.now(),
          tenant,
          subscription,
          tenant,
          subscription,
          signal,
          token
        ),
      this.db
        .prepare(
          `UPDATE signal_deliveries SET delivered_at = ?, claim_token = NULL,
        lease_expires_at = NULL, last_error = NULL
        WHERE tenant_id = ? AND subscription_id = ? AND signal_id = ? AND claim_token = ? AND delivered_at IS NULL`
        )
        .bind(Date.now(), tenant, subscription, signal, token),
    ]);
    if (results[1].meta.changes !== 1) throw new Error("Subscriber delivery claim was lost");
  }
  async fail(tenant: string, subscription: string, signal: string, token: string): Promise<void> {
    // Deliberately store a bounded classification, not provider bodies or URLs.
    const result = await this.db
      .prepare(
        `UPDATE signal_deliveries SET claim_token = NULL,
      lease_expires_at = NULL, last_error = 'delivery_failed'
      WHERE tenant_id = ? AND subscription_id = ? AND signal_id = ? AND claim_token = ? AND delivered_at IS NULL`
      )
      .bind(tenant, subscription, signal, token)
      .run();
    if (result.meta.changes === 1)
      await this.db
        .prepare(
          `UPDATE signal_subscriptions
      SET total_failed = total_failed + 1, last_error = 'delivery_failed', updated_at = ?
      WHERE tenant_id = ? AND id = ?`
        )
        .bind(Date.now(), tenant, subscription)
        .run();
  }
}
export async function deliveryIdempotencyKey(
  tenant: string,
  subscription: string,
  signal: string
): Promise<string> {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify([tenant, subscription, signal]))
  );
  return `spine-signal-${Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}
