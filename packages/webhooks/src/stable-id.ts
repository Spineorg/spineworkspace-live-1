/**
 * Deterministic identifiers.
 *
 * Replay must reproduce the same normalized result, which means the ids minted
 * during normalization cannot be random. `stableId` derives a UUID-shaped value
 * from a seed so the same input always yields the same id.
 */

import { sha256Hex } from "./delivery-key";

export async function stableId(seed: string): Promise<string> {
  const hex = await sha256Hex(seed);
  const variant = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `5${hex.slice(13, 16)}`,
    `${variant}${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join("-");
}

/** Synchronous variant for call sites that already hold a digest. */
export function stableIdFromDigest(digest: string): string {
  const hex = digest.padEnd(32, "0");
  const variant = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `5${hex.slice(13, 16)}`,
    `${variant}${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join("-");
}
