export const API_VERSION = "spineworkspace.io/v1";

export const COMPILER_VERSION = "fabric-0.2.0";

/**
 * Tenant view lane version. Versioned separately from COMPILER_VERSION so adding the
 * lane does not change envConfigSha and invalidate existing pins (ADR-2026-11-05-01).
 */
export const CONFIGURATION_VIEW_LANE_VERSION = "views-0.1.0";

export const FUNDAMENTAL_KINDS = [
  "Environment",
  "Deployment",
  "Service",
  "Route",
  "Capability",
  "Connector",
  "MCPServer",
  "Host",
  "Policy",
  "Role",
  "ConfigurationView",
] as const;

export type FundamentalKind = (typeof FUNDAMENTAL_KINDS)[number];

/** Platform YAML slice deployment overlay per SPINE_ENV (shadow compile only). */
export const DEPLOYMENT_BY_SPINE_ENV: Record<string, string> = {
  test: "cloudflare-test",
  uat: "cloudflare-uat",
  prod: "cloudflare-prod",
  local: "local",
  dev: "local",
  staging: "cloudflare-uat",
};
