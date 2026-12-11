import { z } from "zod";

// Module-scoped ambient declaration so this file typechecks without @types/node
// (the package also runs in edge/worker runtimes). The literal
// process.env.NEXT_PUBLIC_* accesses below are REQUIRED — Next.js statically
// inlines them into client bundles at build time.
declare const process: { env: Record<string, string | undefined> };

// ─── Team-shared client environment ──────────────────────────────────────────
// These NEXT_PUBLIC_* variables are defined once as team-level shared
// environment variables and linked to every repo/project that communicates
// with the platform (web, marketing, platform, agents, docs).
//
// Rules:
// - Apps NEVER read process.env.NEXT_PUBLIC_* directly for these keys.
// - All access goes through getClientEnv() / the typed helpers below.
// - Defaults below mirror the shared values so local dev works with zero
//   setup; CI/build injects the authoritative values at build time.

export const SHARED_CLIENT_ENV_KEYS = [
  "NEXT_PUBLIC_API_BASE_URL",
  "NEXT_PUBLIC_APP_VERSION",
  "NEXT_PUBLIC_DEFAULT_PROFILE",
  "NEXT_PUBLIC_GATEWAY_ENDPOINT",
  "NEXT_PUBLIC_GATEWAY_RETRIES",
  "NEXT_PUBLIC_GATEWAY_TIMEOUT",
  "NEXT_PUBLIC_SESSION_TIMEOUT",
  "NEXT_PUBLIC_SPINE_ENDPOINT",
  "NEXT_PUBLIC_SPINE_NETWORK_ID",
  "NEXT_PUBLIC_SPINE_PROVIDER",
  "NEXT_PUBLIC_TENANT_ID",
  "NEXT_PUBLIC_WORKSPACE_ID",
] as const;

export type SharedClientEnvKey = (typeof SHARED_CLIENT_ENV_KEYS)[number];

const intFromString = (fallback: number) =>
  z
    .string()
    .optional()
    .transform((v) => {
      const n = Number.parseInt(v ?? "", 10);
      return Number.isFinite(n) ? n : fallback;
    });

export const clientEnvSchema = z.object({
  // Platform API — single canonical base URL for all frontend↔backend calls
  NEXT_PUBLIC_API_BASE_URL: z.string().url().default("https://api.spineworkspace.com"),

  // App version surfaced in UI + sent as X-App-Version on API calls
  NEXT_PUBLIC_APP_VERSION: z.string().default("1.0.0"),

  // Profile-aware routing default when no profile is selected
  NEXT_PUBLIC_DEFAULT_PROFILE: z
    .enum(["operator", "integrator", "admin", "analyst", "guest"])
    .default("operator"),

  // Gateway (frontend↔backend communication plane)
  NEXT_PUBLIC_GATEWAY_ENDPOINT: z.string().url().default("https://api.spineworkspace.com/api/v1"),
  NEXT_PUBLIC_GATEWAY_TIMEOUT: intFromString(30_000),
  NEXT_PUBLIC_GATEWAY_RETRIES: intFromString(3),

  // Shared auth session lifetime (ms) — one session across all apps
  NEXT_PUBLIC_SESSION_TIMEOUT: intFromString(3_600_000),

  // Spine (context plane)
  NEXT_PUBLIC_SPINE_ENDPOINT: z.string().url().default("https://api.spineworkspace.com/api/v1/spine"),
  NEXT_PUBLIC_SPINE_NETWORK_ID: z.string().default("spn_0xA1B"),
  NEXT_PUBLIC_SPINE_PROVIDER: z.enum(["gateway-proxy", "direct"]).default("gateway-proxy"),

  // Workspace identity — same tenant/workspace everywhere
  NEXT_PUBLIC_TENANT_ID: z.string().optional().default(""),
  NEXT_PUBLIC_WORKSPACE_ID: z.string().optional().default(""),
});

export type ClientEnv = z.infer<typeof clientEnvSchema>;

let cachedClientEnv: ClientEnv | null = null;

/**
 * Returns the validated team-shared client environment.
 * Safe to call in browser and server contexts — Next.js inlines
 * NEXT_PUBLIC_* values at build time.
 */
export function getClientEnv(): ClientEnv {
  if (cachedClientEnv) return cachedClientEnv;

  const parsed = clientEnvSchema.safeParse({
    NEXT_PUBLIC_API_BASE_URL: process.env.NEXT_PUBLIC_API_BASE_URL,
    NEXT_PUBLIC_APP_VERSION: process.env.NEXT_PUBLIC_APP_VERSION,
    NEXT_PUBLIC_DEFAULT_PROFILE: process.env.NEXT_PUBLIC_DEFAULT_PROFILE,
    NEXT_PUBLIC_GATEWAY_ENDPOINT: process.env.NEXT_PUBLIC_GATEWAY_ENDPOINT,
    NEXT_PUBLIC_GATEWAY_RETRIES: process.env.NEXT_PUBLIC_GATEWAY_RETRIES,
    NEXT_PUBLIC_GATEWAY_TIMEOUT: process.env.NEXT_PUBLIC_GATEWAY_TIMEOUT,
    NEXT_PUBLIC_SESSION_TIMEOUT: process.env.NEXT_PUBLIC_SESSION_TIMEOUT,
    NEXT_PUBLIC_SPINE_ENDPOINT: process.env.NEXT_PUBLIC_SPINE_ENDPOINT,
    NEXT_PUBLIC_SPINE_NETWORK_ID: process.env.NEXT_PUBLIC_SPINE_NETWORK_ID,
    NEXT_PUBLIC_SPINE_PROVIDER: process.env.NEXT_PUBLIC_SPINE_PROVIDER,
    NEXT_PUBLIC_TENANT_ID: process.env.NEXT_PUBLIC_TENANT_ID,
    NEXT_PUBLIC_WORKSPACE_ID: process.env.NEXT_PUBLIC_WORKSPACE_ID,
  });

  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid shared client environment:\n${issues}`);
  }

  cachedClientEnv = parsed.data;
  return cachedClientEnv;
}

/** Reset the cache — test use only. */
export function resetClientEnvCache(): void {
  cachedClientEnv = null;
}

// ─── Typed convenience accessors ─────────────────────────────────────────────

export const getApiBaseUrl = (): string => getClientEnv().NEXT_PUBLIC_API_BASE_URL;
export const getGatewayEndpoint = (): string => getClientEnv().NEXT_PUBLIC_GATEWAY_ENDPOINT;
export const getGatewayTimeout = (): number => getClientEnv().NEXT_PUBLIC_GATEWAY_TIMEOUT;
export const getGatewayRetries = (): number => getClientEnv().NEXT_PUBLIC_GATEWAY_RETRIES;
export const getSpineEndpoint = (): string => getClientEnv().NEXT_PUBLIC_SPINE_ENDPOINT;
export const getSpineNetworkId = (): string => getClientEnv().NEXT_PUBLIC_SPINE_NETWORK_ID;
export const getSpineProvider = (): ClientEnv["NEXT_PUBLIC_SPINE_PROVIDER"] =>
  getClientEnv().NEXT_PUBLIC_SPINE_PROVIDER;
const FORBIDDEN_PUBLIC_TENANTS = new Set([
  "iw-customer-zero",
  "tenant-demo",
  "tenant_demo",
  "tenant-a",
]);

export const getTenantId = (): string => {
  const tenantId = getClientEnv().NEXT_PUBLIC_TENANT_ID;
  if (!tenantId || FORBIDDEN_PUBLIC_TENANTS.has(tenantId)) return "";
  return tenantId;
};
export const getWorkspaceId = (): string => getClientEnv().NEXT_PUBLIC_WORKSPACE_ID;
export const getDefaultProfile = (): ClientEnv["NEXT_PUBLIC_DEFAULT_PROFILE"] =>
  getClientEnv().NEXT_PUBLIC_DEFAULT_PROFILE;
export const getSessionTimeout = (): number => getClientEnv().NEXT_PUBLIC_SESSION_TIMEOUT;
export const getAppVersion = (): string => getClientEnv().NEXT_PUBLIC_APP_VERSION;

/**
 * Headers every cross-repo call to the platform should send.
 * Tenant is session membership — never a public env grant.
 */
export function getSharedRequestHeaders(): Record<string, string> {
  const env = getClientEnv();
  const headers: Record<string, string> = {
    "X-App-Version": env.NEXT_PUBLIC_APP_VERSION,
  };
  if (env.NEXT_PUBLIC_WORKSPACE_ID) {
    headers["X-Workspace-Id"] = env.NEXT_PUBLIC_WORKSPACE_ID;
  }
  return headers;
}
