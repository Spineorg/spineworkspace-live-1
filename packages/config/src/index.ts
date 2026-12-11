// @spineworkspace/config - Runtime config helpers, feature flags, env validation

export {
  REQUIRED_SECRETS,
  assertSecretsBound,
  getEnv,
  serverEnvSchema,
  validateServerEnv,
  type SecretRef,
  type ServerEnv,
} from "./env.ts";

// Team-shared client environment (NEXT_PUBLIC_* linked across repos)
export {
  SHARED_CLIENT_ENV_KEYS,
  clientEnvSchema,
  getApiBaseUrl,
  getAppVersion,
  getClientEnv,
  getDefaultProfile,
  getGatewayEndpoint,
  getGatewayRetries,
  getGatewayTimeout,
  getSessionTimeout,
  getSharedRequestHeaders,
  getSpineEndpoint,
  getSpineNetworkId,
  getSpineProvider,
  getTenantId,
  getWorkspaceId,
  resetClientEnvCache,
  type ClientEnv,
  type SharedClientEnvKey,
} from "./client-env.ts";

// --- Feature flags stubs ---
export const featureFlagsSchema = {};
export type FeatureFlags = Record<string, unknown>;

export function getFeatureFlags(): FeatureFlags {
  return {};
}

export function isFeatureEnabled(_flag: string): boolean {
  return false;
}

// Platform YAML / compiler slice: import `@spineworkspace/config/platform-config`
// (Node-only — not re-exported here to avoid Next.js client bundles pulling fs/path).

/** Semantic provider slots from merged config — Node/scripts/workers only; not for client bundles. */
export {
  resolve,
  resolveConfigValue,
  resolveEnvLogicalName,
  resolveSecretPointer,
  type ProviderResolver,
} from "./resolve-providers.ts";

export {
  getProviderAdapter,
  registerProviderAdapter,
  requireProviderAdapter,
  type ProviderAdapterFactory,
} from "./provider-registry.ts";

export {
  SECURE_PROPERTY_PREFIX,
  isSecurePropertyPointer,
  resolveSecurePropertyBinding,
  secretsAccessPrefix,
  secretsBootstrapKeyEnv,
} from "./secure-properties.ts";

export { expandResourceTypeInstances } from "./expand-config-fabric.ts";
