/**
 * Deterministic canonical serialization + hashing for the Fortress plane.
 *
 * Mirrors the pattern in packages/capability/src/canonical-json.ts: object keys
 * are sorted, arrays preserve order, `undefined` is dropped — so the hash is
 * stable across runtimes (Node 22, Cloudflare Workers). Hashing uses the Web
 * Crypto API (`globalThis.crypto.subtle`), available in both environments.
 *
 * These helpers are duplicated here (rather than imported from the capability
 * package) so spine-schema, a leaf contracts package, takes on no cross-package
 * runtime dependency for its tamper-evidence chain.
 */

export function canonicalize(value: unknown): string {
  return JSON.stringify(normalize(value));
}

function normalize(value: unknown): unknown {
  if (value === null || typeof value !== "object") {
    return typeof value === "undefined" ? null : value;
  }
  if (Array.isArray(value)) return value.map(normalize);

  const source = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(source).sort()) {
    if (typeof source[key] === "undefined") continue;
    out[key] = normalize(source[key]);
  }
  return out;
}

export function toHex(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) out += byte.toString(16).padStart(2, "0");
  return out;
}

export async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return toHex(new Uint8Array(digest));
}

export async function contentHash(value: unknown): Promise<string> {
  return sha256Hex(canonicalize(value));
}
