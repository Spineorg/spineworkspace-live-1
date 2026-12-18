/**
 * Delivery identity.
 *
 * The delivery key is the idempotency anchor for the whole ingress path. It is
 * derived only from facts the provider repeats on a retry — never from the
 * receive time or a generated trace id — so a redelivery, a retry and a
 * checkpoint replay all resolve to the same key.
 *
 * The key is scoped to the attributed tenant. Two tenants can receive events
 * with the same provider delivery id (or the same body), and one tenant's
 * delivery must never be dropped as a duplicate of another's.
 */

import type { IngressSourceKind } from "./contracts";

/**
 * Key segment for a delivery that no verified mapping attributed to a tenant.
 * Real tenants are written as `tenant:<id>`, so this marker cannot collide with
 * a tenant id.
 */
export const UNATTRIBUTED_DELIVERY_SCOPE = "unattributed";

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/** Content digest of the raw body, used for provenance and as a fallback identity. */
export async function digestPayload(rawBody: string): Promise<string> {
  return sha256Hex(rawBody);
}

export interface DeliveryKeyInput {
  source_kind: IngressSourceKind;
  provider: string;
  /**
   * The tenant the delivery is attributed to, resolved before the key is built.
   * Null when no verified tenant exists: the key then carries the explicit
   * `unattributed` scope, so such a delivery is still idempotent without being
   * credited to a tenant it was never proven to belong to.
   */
  tenant_id: string | null | undefined;
  delivery_id?: string | null;
  payload_digest: string;
}

/**
 * Build the idempotency key:
 * `<source_kind>:<provider>:<tenant:<id> | unattributed>:<id:<delivery id> | digest:<sha256>>`.
 *
 * When the provider supplies a delivery id we key on it, so two genuinely
 * different events that happen to share a body are still distinct. When it does
 * not, we key on the body digest, so an identical redelivery is still caught.
 * The tenant id is URI-encoded so a `:` inside it cannot shift the segments.
 */
export function deriveDeliveryKey(input: DeliveryKeyInput): string {
  const provider = input.provider.trim().toLowerCase();
  const tenant = (input.tenant_id ?? "").trim();
  const scope = tenant ? `tenant:${encodeURIComponent(tenant)}` : UNATTRIBUTED_DELIVERY_SCOPE;
  const deliveryId = (input.delivery_id ?? "").trim();
  const identity = deliveryId ? `id:${deliveryId}` : `digest:${input.payload_digest}`;
  return `${input.source_kind}:${provider}:${scope}:${identity}`;
}
