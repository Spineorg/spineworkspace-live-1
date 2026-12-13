/** Private delivery core. All network dispatch is injected by the strictly-public delivery Worker. */
export interface DeveloperDeliveryEnv {
  DB?: D1Database;
  DEVELOPER_WEBHOOK_ENCRYPTION_KEY?: string;
  DEVELOPER_WEBHOOK_ALLOWED_ORIGINS?: string;
}
export interface DeliveryScope {
  tenantId: string;
  workspaceId: string;
}
export const DEVELOPER_EVENT = "developer.check.completed" as const;
const encoder = new TextEncoder();
const bytes = (value: string) => encoder.encode(value);
const hex = (value: ArrayBuffer) =>
  [...new Uint8Array(value)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
export const sha256 = async (value: string) =>
  hex(await crypto.subtle.digest("SHA-256", bytes(value)));
function keyBytes(key: string | undefined): Uint8Array | null {
  try {
    const value = Uint8Array.from(atob(key ?? ""), (char) => char.charCodeAt(0));
    return value.length === 32 ? value : null;
  } catch {
    return null;
  }
}
export function approvedWebhookOrigins(value: string | undefined): string[] {
  return [
    ...new Set(
      (value ?? "")
        .split(",")
        .map((item) => item.trim())
        .filter((item) => {
          try {
            const url = new URL(item);
            return validPublicUrl(url) && url.href === `${url.origin}/`;
          } catch {
            return false;
          }
        })
        .map((item) => new URL(item).origin)
    ),
  ];
}
function validPublicUrl(url: URL): boolean {
  const host = url.hostname.toLowerCase();
  return (
    url.protocol === "https:" &&
    !url.port &&
    !url.username &&
    !url.password &&
    !url.search &&
    !url.hash &&
    /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(host) &&
    !/^\d+(?:\.\d+)*$/.test(host) &&
    !/(?:^|\.)(?:localhost|local|internal|invalid|test|arpa)$/.test(host) &&
    !host.endsWith(".")
  );
}
export function approvedWebhookUrl(value: unknown, configured: string | undefined): string | null {
  if (
    typeof value !== "string" ||
    value.length > 2048 ||
    value.includes("\\") ||
    [...value].some((char) => char.charCodeAt(0) <= 32)
  )
    return null;
  try {
    const url = new URL(value);
    return validPublicUrl(url) && approvedWebhookOrigins(configured).includes(url.origin)
      ? url.href
      : null;
  } catch {
    return null;
  }
}
export function deliveryConfigured(env: DeveloperDeliveryEnv): boolean {
  return Boolean(
    env.DB &&
    keyBytes(env.DEVELOPER_WEBHOOK_ENCRYPTION_KEY) &&
    approvedWebhookOrigins(env.DEVELOPER_WEBHOOK_ALLOWED_ORIGINS).length
  );
}
export async function encryptWebhookSecret(secret: string, key: string): Promise<string> {
  const raw = keyBytes(key);
  if (!raw) throw new Error("delivery_key_unavailable");
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const imported = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt"]);
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, imported, bytes(secret));
  return JSON.stringify({
    v: 1,
    iv: btoa(String.fromCharCode(...iv)),
    data: btoa(String.fromCharCode(...new Uint8Array(encrypted))),
  });
}
async function decryptWebhookSecret(ciphertext: string, key: string): Promise<string> {
  const raw = keyBytes(key);
  if (!raw) throw new Error("delivery_key_unavailable");
  const body = JSON.parse(ciphertext) as { v: number; iv: string; data: string };
  if (body.v !== 1) throw new Error("invalid_ciphertext");
  const imported = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: Uint8Array.from(atob(body.iv), (c) => c.charCodeAt(0)) },
    imported,
    Uint8Array.from(atob(body.data), (c) => c.charCodeAt(0))
  );
  return new TextDecoder().decode(plain);
}
export async function webhookSignature(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    bytes(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  return hex(await crypto.subtle.sign("HMAC", key, bytes(value)));
}
async function signatureMatches(
  secret: string,
  value: string,
  signature: string | null
): Promise<boolean> {
  if (!signature || !/^[a-f0-9]{64}$/.test(signature)) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    bytes(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"]
  );
  const binary = Uint8Array.from(signature.match(/../g)!, (pair) => parseInt(pair, 16));
  return crypto.subtle.verify("HMAC", key, binary, bytes(value));
}
interface OutboxRow {
  id: string;
  event_id: string;
  endpoint_id: string;
  payload_json: string;
  payload_sha256: string;
  attempts: number;
  claim_id: string;
  tenant_id: string;
  workspace_id: string;
}
interface EndpointRow {
  revision: number;
  url: string;
  state: string;
  secret_ciphertext: string;
}

async function verifiedWrite(statement: D1PreparedStatement): Promise<void> {
  const result = await statement.run();
  if (result.success !== true) throw new Error("delivery_persistence_unavailable");
}

/** Bounded at-least-once transport. Stable delivery IDs let receivers deduplicate lost acknowledgements. */
export async function drainDeveloperDeliveries(
  env: DeveloperDeliveryEnv,
  send: (request: Request) => Promise<Response>,
  scope?: DeliveryScope,
  deliveryId?: string
): Promise<{ available: boolean; attempted: number; acknowledged: number }> {
  if (!deliveryConfigured(env)) return { available: false, attempted: 0, acknowledged: 0 };
  const db = env.DB!;
  const now = new Date();
  // A crashed in-flight attempt has an unknown transport outcome. Never call it acknowledged.
  await verifiedWrite(
    db
      .prepare(
        "UPDATE developer_delivery_attempts SET outcome='unverified',finished_at=?1 WHERE outcome='sending' AND delivery_id IN (SELECT id FROM developer_delivery_outbox WHERE state='sending' AND lease_until<=?1 LIMIT 100)"
      )
      .bind(now.toISOString())
  );
  // Paused/revoked endpoints must not leave an expired claim permanently labelled sending.
  await verifiedWrite(
    db
      .prepare(
        "UPDATE developer_delivery_outbox SET state=CASE WHEN EXISTS(SELECT 1 FROM developer_webhooks w WHERE w.id=endpoint_id AND w.tenant_id=developer_delivery_outbox.tenant_id AND w.workspace_id=developer_delivery_outbox.workspace_id AND w.state='revoked') THEN 'cancelled' ELSE 'held' END,claim_id=NULL,lease_until=NULL,last_error='endpoint_not_active' WHERE id IN (SELECT o.id FROM developer_delivery_outbox o JOIN developer_webhooks w ON w.id=o.endpoint_id AND w.tenant_id=o.tenant_id AND w.workspace_id=o.workspace_id WHERE w.state IN ('paused','revoked') AND (o.state IN ('queued','retry') OR (o.state='sending' AND o.lease_until<=?1)) LIMIT 100)"
      )
      .bind(now.toISOString())
  );
  await verifiedWrite(
    db
      .prepare(
        "UPDATE developer_delivery_outbox SET state='failed',claim_id=NULL,lease_until=NULL,last_error='acknowledgement_not_confirmed' WHERE id IN (SELECT id FROM developer_delivery_outbox WHERE state='sending' AND attempts>=3 AND lease_until<=?1 LIMIT 100)"
      )
      .bind(now.toISOString())
  );
  const selected = await db
    .prepare(
      `SELECT id FROM developer_delivery_outbox WHERE ((state IN ('queued','retry') AND next_attempt_at <= ?1) OR (state='sending' AND lease_until <= ?1)) AND attempts < 3${scope ? " AND tenant_id=?2 AND workspace_id=?3" : ""}${deliveryId ? ` AND id=?${scope ? 4 : 2}` : ""} ORDER BY created_at,id LIMIT 10`
    )
    .bind(
      now.toISOString(),
      ...(scope ? [scope.tenantId, scope.workspaceId] : []),
      ...(deliveryId ? [deliveryId] : [])
    )
    .all<{ id: string }>();
  let attempted = 0,
    acknowledged = 0;
  if (selected.success !== true || !Array.isArray(selected.results))
    throw new Error("delivery_read_unavailable");
  for (const candidate of selected.results) {
    const claim = crypto.randomUUID(),
      started = new Date().toISOString();
    const row = await db
      .prepare(
        `UPDATE developer_delivery_outbox SET state='sending', claim_id=?1, lease_until=?2, attempts=attempts+1 WHERE id=?3 AND attempts < 3 AND ((state IN ('queued','retry') AND next_attempt_at <= ?4) OR (state='sending' AND lease_until <= ?4)) AND EXISTS(SELECT 1 FROM developer_webhooks w WHERE w.id=endpoint_id AND w.state='active' AND w.tenant_id=developer_delivery_outbox.tenant_id AND w.workspace_id=developer_delivery_outbox.workspace_id) RETURNING id,event_id,endpoint_id,payload_json,payload_sha256,attempts,claim_id,tenant_id,workspace_id`
      )
      .bind(claim, new Date(Date.now() + 30_000).toISOString(), candidate.id, started)
      .first<OutboxRow>();
    if (!row) continue;
    const attemptId = `dat_${crypto.randomUUID()}`;
    await verifiedWrite(
      db
        .prepare(
          "INSERT INTO developer_delivery_attempts(id,delivery_id,attempt,started_at,outcome) VALUES(?1,?2,?3,?4,'sending')"
        )
        .bind(attemptId, row.id, row.attempts, started)
    );
    const endpoint = await db
      .prepare(
        "SELECT revision,url,state,secret_ciphertext FROM developer_webhooks WHERE id=?1 AND tenant_id=?2 AND workspace_id=?3"
      )
      .bind(row.endpoint_id, row.tenant_id, row.workspace_id)
      .first<EndpointRow>();
    let statusCode: number | null = null,
      outcome = "unavailable",
      error: string | null = "delivery_unavailable",
      receipt: string | null = null;
    try {
      if (!endpoint || endpoint.state !== "active") {
        outcome = endpoint?.state === "paused" ? "held" : "cancelled";
        error = "endpoint_not_active";
      } else {
        const url = approvedWebhookUrl(endpoint.url, env.DEVELOPER_WEBHOOK_ALLOWED_ORIGINS);
        if (!url) throw new Error("destination_unavailable");
        const secret = await decryptWebhookSecret(
          endpoint.secret_ciphertext,
          env.DEVELOPER_WEBHOOK_ENCRYPTION_KEY!
        );
        const timestamp = String(Math.floor(Date.now() / 1000));
        const signature = await webhookSignature(
          secret,
          `${timestamp}.${row.id}.${row.payload_json}`
        );
        // Recheck current state after asynchronous crypto, immediately before the network boundary.
        const current = await db
          .prepare(
            "SELECT revision,url,state,secret_ciphertext FROM developer_webhooks WHERE id=?1 AND tenant_id=?2 AND workspace_id=?3"
          )
          .bind(row.endpoint_id, row.tenant_id, row.workspace_id)
          .first<EndpointRow>();
        if (
          !current ||
          current.state !== "active" ||
          current.revision !== endpoint.revision ||
          current.url !== url
        ) {
          outcome =
            current?.state === "paused"
              ? "held"
              : !current || current.state === "revoked"
                ? "cancelled"
                : "unavailable";
          error = "endpoint_not_active";
          throw new Error("endpoint_changed");
        }
        attempted++;
        const response = await send(
          new Request(url, {
            method: "POST",
            body: row.payload_json,
            redirect: "manual",
            signal: AbortSignal.timeout(5_000),
            headers: {
              "content-type": "application/json",
              "idempotency-key": row.id,
              "x-spine-delivery-id": row.id,
              "x-spine-event-id": row.event_id,
              "x-spine-timestamp": timestamp,
              "x-spine-signature": `v1=${signature}`,
            },
          })
        );
        statusCode = response.status;
        const reader = response.body?.getReader();
        let raw = "",
          size = 0;
        if (reader)
          try {
            while (true) {
              const chunk = await reader.read();
              if (chunk.done) break;
              size += chunk.value.byteLength;
              if (size > 2048) throw new Error("receipt_unavailable");
              raw += new TextDecoder().decode(chunk.value);
            }
          } finally {
            await reader.cancel();
          }
        const expected = JSON.stringify({
          deliveryId: row.id,
          eventId: row.event_id,
          payloadSha256: row.payload_sha256,
          accepted: true,
        });
        const parsed: unknown = JSON.parse(raw);
        const valid =
          parsed &&
          typeof parsed === "object" &&
          Object.keys(parsed).length === 4 &&
          "deliveryId" in parsed &&
          parsed.deliveryId === row.id &&
          "eventId" in parsed &&
          parsed.eventId === row.event_id &&
          "payloadSha256" in parsed &&
          parsed.payloadSha256 === row.payload_sha256 &&
          "accepted" in parsed &&
          parsed.accepted === true;
        if (
          response.ok &&
          valid &&
          (await signatureMatches(
            secret,
            expected,
            response.headers.get("x-spine-receipt-signature")
          ))
        ) {
          outcome = "acknowledged";
          error = null;
          receipt = expected;
        } else {
          outcome = "unverified";
          error = "receipt_unverified";
        }
      }
    } catch {
      /* Do not persist raw network errors, response bodies or signing material. */
    }
    const finished = new Date().toISOString();
    const state =
      outcome === "acknowledged"
        ? "delivered"
        : outcome === "cancelled"
          ? "cancelled"
          : outcome === "held"
            ? "held"
            : row.attempts >= 3
              ? "failed"
              : "retry";
    const persisted = await db.batch([
      db
        .prepare(
          "UPDATE developer_delivery_attempts SET finished_at=?1,status_code=?2,outcome=?3 WHERE id=?4"
        )
        .bind(finished, statusCode, outcome, attemptId),
      db
        .prepare(
          "UPDATE developer_delivery_outbox SET state=CASE WHEN ?1='delivered' THEN 'delivered' WHEN EXISTS(SELECT 1 FROM developer_webhooks w WHERE w.id=endpoint_id AND w.tenant_id=developer_delivery_outbox.tenant_id AND w.workspace_id=developer_delivery_outbox.workspace_id AND w.state='revoked') THEN 'cancelled' WHEN EXISTS(SELECT 1 FROM developer_webhooks w WHERE w.id=endpoint_id AND w.tenant_id=developer_delivery_outbox.tenant_id AND w.workspace_id=developer_delivery_outbox.workspace_id AND w.state='paused') THEN 'held' ELSE ?1 END,claim_id=NULL,lease_until=NULL,next_attempt_at=?2,delivered_at=?3,receipt_json=?4,last_error=?5 WHERE id=?6 AND claim_id=?7"
        )
        .bind(
          state,
          new Date(Date.now() + 30_000 * row.attempts).toISOString(),
          receipt ? finished : null,
          receipt,
          error,
          row.id,
          claim
        ),
    ]);
    if (
      persisted.length !== 2 ||
      persisted.some((result) => result.success !== true) ||
      persisted[1].meta.changes !== 1
    )
      throw new Error("delivery_persistence_unavailable");
    if (receipt) acknowledged++;
  }
  return { available: true, attempted, acknowledged };
}
