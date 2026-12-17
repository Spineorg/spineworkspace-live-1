import { readFileSync } from "node:fs";
import { repositoryPath } from "./repository-path";
import { oneAuthConfiguration } from "./one-auth";

export type EnvironmentProfile = "development" | "customer_zero" | "external";

type EnvironmentRegistry = {
  version: string;
  state: "declared";
  description: string;
  frontendTools: { id: string; status: "in-use" | "allowed"; contract: "published-headless-api" }[];
  profiles: Record<EnvironmentProfile, Record<string, any>>;
};

export function getEnvironmentConfiguration(profile?: EnvironmentProfile) {
  const registry = JSON.parse(
    readFileSync(repositoryPath("config/environments/registry.json"), "utf8"),
  ) as EnvironmentRegistry;
  const profiles = profile ? { [profile]: registry.profiles[profile] } : registry.profiles;
  if (profile && !registry.profiles[profile]) throw new Error("environment_profile_not_found");
  return {
    version: registry.version,
    state: registry.state,
    description: registry.description,
    frontendTools: registry.frontendTools,
    profiles,
    evidence: "repository_declared",
    secrets: "not_included",
  };
}

export function observePlatformLiveness() {
  return {
    service: "platform",
    status: "healthy",
    ready: true,
    evidence: "process_observation",
    observedAt: new Date().toISOString(),
  };
}

function gatewayHealthUrl(): string | null {
  const raw = process.env.GATEWAY_HEALTH_URL?.trim();
  if (!raw) return null;
  const url = new URL(raw);
  const production = process.env.NODE_ENV === "production" || process.env.REPLIT_DEPLOYMENT === "1";
  if (url.username || url.password || url.search || url.hash || !["http:", "https:"].includes(url.protocol) || (production && url.protocol !== "https:")) {
    throw new Error("gateway_health_url_invalid");
  }
  return url.toString();
}

export async function observePlatformReadiness() {
  const production = process.env.NODE_ENV === "production" || process.env.REPLIT_DEPLOYMENT === "1";
  const persistenceConfigured = Boolean(process.env.DATABASE_URL || process.env.DEV_DATABASE_URL);
  const persistenceState = persistenceConfigured ? "verified" : production ? "configuration_required" : "not_configured";
  const identity = oneAuthConfiguration();
  const identityConfigured = identity.configured;
  const identityState = identityConfigured ? "verified" : production ? "configuration_required" : "not_configured";
  const checks = [
    { id: "process", state: "verified", detail: "Platform process responded" },
    { id: "persistence", state: persistenceState, detail: persistenceConfigured ? "Persistent store configuration is present" : production ? "DATABASE_URL or DEV_DATABASE_URL is required in production" : "Development persistence is not configured" },
    { id: "identity", state: identityState, detail: identityConfigured ? "One Auth issuer, audience, and JWKS are configured" : production ? "One Auth is not configured" : "Development One Auth is not configured" },
  ];
  const rawGatewayUrl = process.env.GATEWAY_HEALTH_URL?.trim();
  let gatewayUrl: string | null = null;
  let gatewayCheck: { id: string; state: string; detail: string } = { id: "gateway", state: "not_configured", detail: "Gateway health probe is not configured" };
  if (rawGatewayUrl) {
    try {
      gatewayUrl = gatewayHealthUrl();
    } catch {
      gatewayCheck = { id: "gateway", state: "configuration_invalid", detail: "Gateway health URL is invalid" };
    }
  }
  if (gatewayUrl) {
    const started = Date.now();
    try {
      const response = await fetch(gatewayUrl, { headers: { accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(4_000) });
      gatewayCheck = response.ok
        ? { id: "gateway", state: "verified", detail: `Gateway responded ${response.status} in ${Date.now() - started}ms` }
        : { id: "gateway", state: "unavailable", detail: `Gateway returned ${response.status}` };
    } catch {
      gatewayCheck = { id: "gateway", state: "unavailable", detail: "Gateway health request failed" };
    }
  }
  checks.push(gatewayCheck);
  const ready = checks.every(check => ["verified", "not_configured"].includes(check.state));
  return {
    service: "platform",
    status: ready ? "ready" : "configuration_required",
    ready,
    evidence: "configuration_observation",
    observedAt: new Date().toISOString(),
    checks,
  };
}
