import { getConfigPath, getConfigString } from "./config-path.ts";
import type { PlatformConfigDocument } from "./platform-config.ts";

/** Mule-style secure property prefix — secret *values*, not route access policy. */
export const SECURE_PROPERTY_PREFIX = "secure::";

export function isSecurePropertyPointer(pointer: string): boolean {
  return pointer.trim().startsWith(SECURE_PROPERTY_PREFIX);
}

/** Logical path after `secure::` (e.g. `identity.managementKey`). */
export function securePropertyPath(pointer: string): string {
  return pointer.trim().slice(SECURE_PROPERTY_PREFIX.length);
}

/**
 * Map `secure::identity.managementKey` → next pointer (`env.*`, `secrets.*`).
 * Keys in `secure_property_bindings` use dotted logical paths as flat map keys.
 */
export function resolveSecurePropertyBinding(cfg: PlatformConfigDocument, pointer: string): string | undefined {
  if (!isSecurePropertyPointer(pointer)) return undefined;
  const path = securePropertyPath(pointer);
  const bindings = getConfigPath(cfg, "secure_property_bindings");
  if (typeof bindings === "object" && bindings !== null && !Array.isArray(bindings)) {
    const direct = (bindings as Record<string, unknown>)[path];
    if (typeof direct === "string" && direct.trim()) return direct.trim();
  }
  return getConfigString(cfg, `secure_property_bindings.${path}`);
}

export function secretsAccessPrefix(cfg: PlatformConfigDocument): string | undefined {
  return getConfigString(cfg, "secrets.access");
}

/** Deploy-time bootstrap key for decrypting secure properties (never stored in Git). */
export function secretsBootstrapKeyEnv(cfg: PlatformConfigDocument): string | undefined {
  const keyRef = getConfigString(cfg, "secrets.key");
  if (!keyRef?.trim()) return undefined;
  const m = keyRef.trim().match(/^\$\{([A-Z][A-Z0-9_]*)\}$/);
  return m?.[1];
}
