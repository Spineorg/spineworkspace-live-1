/**
 * Agentic Home server runtime helper (ADR-2026-11-26-05).
 *
 * Aligns strictly with @spineworkspace/contracts/platform-runtime
 * (`2026-11-28.platform-runtime.v1`) and NirmalPrinceJ/spine-marketplace.
 * Zero hardcoded credentials and zero fabricated workspace data.
 */

export const PLATFORM_RUNTIME_CONTRACT_VERSION = "2026-11-28.platform-runtime.v1" as const;
export const SPINE_MARKETPLACE_REPO_URL =
  "https://github.com/NirmalPrinceJ/spine-marketplace" as const;
export const SPINE_MARKETPLACE_CATALOG_RAW_URL =
  "https://raw.githubusercontent.com/NirmalPrinceJ/spine-marketplace/main/marketplace/catalog.json" as const;

export function agenticGatewayOrigin(): string {
  const raw =
    process.env.IW_GATEWAY_URL?.trim() ||
    process.env.GATEWAY_URL?.trim() ||
    process.env.NEXT_PUBLIC_IW_API_URL?.trim() ||
    "https://gateway.spineworkspace.com";
  return raw.replace(/\/+$/, "");
}

function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function computeAgenticSyncRevision(parts: string[]): string {
  return `sync:v1:${fnv1aHex(parts.join("|"))}`;
}
