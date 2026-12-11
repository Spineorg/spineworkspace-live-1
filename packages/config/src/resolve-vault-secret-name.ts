import { findPlatformConfigRoot, resolvePlatformConfiguration } from "./platform-config.ts";
import { resolveSecretPointer } from "./resolve-providers.ts";
import { isSecurePropertyPointer } from "./secure-properties.ts";

export type ResolveVaultSecretNameInput = {
  pointerOrName: string;
  spineEnv?: string;
  configRoot?: string;
};

/**
 * Resolve a config pointer (`secure::…`, `secrets.*`, `env.*`) or UPPER_SNAKE vault key to the
 * process/vault secret name used for fetch. Never returns a secret value.
 */
export function resolveVaultSecretName(input: ResolveVaultSecretNameInput): string {
  const name = input.pointerOrName.trim();
  const spineEnv = input.spineEnv ?? process.env.SPINE_ENV ?? "test";
  const configRoot = input.configRoot ?? findPlatformConfigRoot();

  if (/^[A-Z][A-Z0-9_]{2,80}$/.test(name)) {
    return name;
  }

  const { effective } = resolvePlatformConfiguration({ spineEnv, configRoot });
  const resolved = resolveSecretPointer(effective, name);
  if (!resolved) {
    if (isSecurePropertyPointer(name)) {
      throw new Error(`secure property binding missing for ${name}`);
    }
    throw new Error(`could not resolve secret pointer: ${name}`);
  }
  return resolved;
}
