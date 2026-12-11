import { getConfigString } from "./config-path.ts";
import {
  findPlatformConfigRoot,
  resolvePlatformConfiguration,
  type PlatformConfigDocument,
  type ResolvePlatformConfigurationInput,
} from "./platform-config.ts";
import { resolve } from "./resolve-providers.ts";

export type InfisicalVaultConfig = {
  slug: string;
  projectId: string;
  environment: string;
  path: string;
};

export type DescopeIdentityConfig = {
  projectId: string;
  managementKeySecretRef: string;
  baseUrl: string;
  hostTenant: string;
};

export type SpineVaultContext = {
  spineEnv: string;
  layers: string[];
  infisical: InfisicalVaultConfig;
  descope: DescopeIdentityConfig;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function readString(obj: Record<string, unknown> | null, key: string): string | undefined {
  const v = obj?.[key];
  return typeof v === "string" && v.trim().length > 0 ? v.trim() : undefined;
}

/** Read Infisical vault target from merged platform YAML (config/base.yaml + environment). */
export function readInfisicalVaultConfig(effective: PlatformConfigDocument): InfisicalVaultConfig {
  const vault = asRecord(effective.vault);
  const infisical = asRecord(vault?.infisical);
  const projectId = readString(infisical, "projectId");
  if (!projectId) {
    throw new Error("vault.infisical.projectId missing — set it in config/base.yaml");
  }
  const overlayEnv = getConfigString(effective, "infra_tool_wiring.vault.project_env");
  return {
    slug: readString(infisical, "slug") ?? "iw-providers",
    projectId,
    environment:
      overlayEnv ??
      readString(infisical, "environment") ??
      process.env.INFISICAL_ENV ??
      process.env.INFISICAL_ENVIRONMENT ??
      "prod",
    path: readString(infisical, "path") ?? process.env.INFISICAL_PATH ?? "/",
  };
}

/** @deprecated name — identity slot from config; adapter id lives in YAML only. */
export function readDescopeIdentityConfig(effective: PlatformConfigDocument): DescopeIdentityConfig {
  const ap = resolve(effective).authProvider;
  return {
    projectId: ap.projectId,
    managementKeySecretRef: ap.managementKeyVaultSecretName,
    baseUrl: ap.baseUrl ?? "https://api.descope.com",
    hostTenant: ap.hostTenant ?? "",
  };
}

export function resolveSpineVaultContext(
  input: Pick<ResolvePlatformConfigurationInput, "spineEnv" | "spineConfigPath" | "deployment" | "configRoot"> = {}
): SpineVaultContext {
  const spineEnv =
    input.spineEnv ??
    process.env.SPINE_ENV ??
    (() => {
      throw new Error("SPINE_ENV required (or pass spineEnv) to resolve vault context from YAML");
    })();

  const { effective, layers } = resolvePlatformConfiguration({ ...input, spineEnv });
  return {
    spineEnv,
    layers,
    infisical: readInfisicalVaultConfig(effective),
    descope: readDescopeIdentityConfig(effective),
  };
}

export function findRepoConfigRoot(): string {
  return findPlatformConfigRoot();
}
