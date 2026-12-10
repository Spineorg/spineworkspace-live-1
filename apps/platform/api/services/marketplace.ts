import indexJson from "../../contracts/marketplace-bindings/index.json";
import developmentJson from "../../contracts/marketplace-bindings/development.json";
import customerZeroJson from "../../contracts/marketplace-bindings/customer_zero.json";
import externalJson from "../../contracts/marketplace-bindings/external.json";
import type { CompiledBindingIndex, CompiledProfileBinding, GatewayObservation, RuntimeProfile } from "../../contracts/platform";
import { runtimeProfiles } from "../../contracts/platform";

const index = indexJson as CompiledBindingIndex;
const profiles = { development: developmentJson as CompiledProfileBinding, customer_zero: customerZeroJson as CompiledProfileBinding, external: externalJson as CompiledProfileBinding };
export const getCompiledIndex = () => index;
export const isRuntimeProfile = (value: string): value is RuntimeProfile => runtimeProfiles.includes(value as RuntimeProfile);
export const getCompiledProfile = (profile: RuntimeProfile): CompiledProfileBinding => profiles[profile];
export function getCompiledListing(profile: RuntimeProfile, listingId: string) {
  const listing = getCompiledProfile(profile).packages.find(item => item.id === listingId);
  return listing ? { ...listing, profiles: [profile], evidence: { level: listing.evidence.level, predicates: listing.evidence.predicates, evaluatedAt: listing.evidence.evaluatedAt } } : null;
}

const gatewayUrl = "https://gateway.spineworkspace.com/api/v1/connectors/catalog";
const selectedIds = new Set(["salesforce", "hubspot", "slack", "notion", "google-drive", "zendesk"]);
type GatewayPayload = { marketplace?: { counts?: Record<string, number>; external?: { apps?: { id: string; name: string; category: string; routes: string[]; availability: string; liveRead: boolean }[] } } };

export async function observeGateway(): Promise<GatewayObservation> {
  const started = Date.now();
  try {
    const response = await fetch(gatewayUrl, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(12_000) });
    if (!response.ok) return { state: "unavailable", observedAt: new Date().toISOString(), source: gatewayUrl, status: response.status, latencyMs: Date.now() - started, reason: "gateway_http_error" };
    const payload = await response.json() as GatewayPayload;
    return { state: "observed", observedAt: new Date().toISOString(), source: gatewayUrl, status: response.status, latencyMs: Date.now() - started, counts: payload.marketplace?.counts ?? {}, connectors: payload.marketplace?.external?.apps?.filter(item => selectedIds.has(item.id)) ?? [] };
  } catch {
    return { state: "unavailable", observedAt: new Date().toISOString(), source: gatewayUrl, latencyMs: Date.now() - started, reason: "gateway_observation_failed" };
  }
}

export async function observeOneAuthDiscovery() {
  const url = "https://auth.spineworkspace.com/.well-known/oauth-authorization-server";
  try {
    const response = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
    if (!response.ok) return { state: "unavailable" as const, source: url, status: response.status, sessionVerified: false };
    const metadata = await response.json() as { issuer?: string; jwks_uri?: string };
    return { state: "observed" as const, source: url, status: response.status, observedAt: new Date().toISOString(), issuer: metadata.issuer ?? null, jwksUri: metadata.jwks_uri ?? null, sessionVerified: false, note: "Issuer metadata is available. No user session or authority is inferred." };
  } catch {
    return { state: "unavailable" as const, source: url, sessionVerified: false };
  }
}
