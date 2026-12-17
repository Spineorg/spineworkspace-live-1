/**
 * Delivery identity.
 *
 * The delivery key is the idempotency anchor for the whole ingress path. It is
 * derived only from facts the provider repeats on a retry — never from the
 * receive time or a generated trace id — so a redelivery, a retry and a
 * checkpoint replay all resolve to the same key.
 */

import type { IngressSourceKind } from "./contracts";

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
  delivery_id?: string | null;
  payload_digest: string;
}

/**
 * Build the idempotency key.
 *
 * When the provider supplies a delivery id we key on it, so two genuinely
 * different events that happen to share a body are still distinct. When it does
 * not, we key on the body digest, so an identical redelivery is still caught.
 */
export function deriveDeliveryKey(input: DeliveryKeyInput): string {
  const provider = input.provider.trim().toLowerCase();
  const deliveryId = (input.delivery_id ?? "").trim();
  const identity = deliveryId ? `id:${deliveryId}` : `digest:${input.payload_digest}`;
  return `${input.source_kind}:${provider}:${identity}`;
}
