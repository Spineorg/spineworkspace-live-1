/** Resolve verified host routes first; platform intelligence requires explicit policy. */

import type {
  ModelRoute,
  ModelRoutingAuthority,
  IntelligenceRequirements,
  ModelRouteResolution,
} from "@spineworkspace/contracts/infrastructure";

const TIER_ORDER: Record<string, number> = {
  free: 0,
  fast: 1,
  balanced: 2,
  frontier: 3,
};

export function resolveConnectedModelRoute(
  authority: ModelRoutingAuthority,
  requirements: IntelligenceRequirements,
  routes: ModelRoute[]
): ModelRouteResolution {
  if (!authority.tenantId || !authority.principalId) {
    return {
      state: "authorization_denied",
      reason: "Missing tenant or principal authority in request context",
    };
  }

  if (!routes || routes.length === 0) {
    return {
      state: "activation_required",
      capability: requirements.intent,
      reason: `No connected model routes discovered for tenant ${authority.tenantId}. Connect a host or provider to activate.`,
    };
  }

  const now = Date.now();
  let hadFloorExclusion = false;

  // Step 1: Filter to candidates within authority and health boundaries
  const eligibleCandidates: ModelRoute[] = [];

  for (const route of routes) {
    // Routes arrive from trusted server inventory, never client-provided claims.
    if (!isVerifiedModelRoute(route)) continue;
    if (route.tenant_id !== authority.tenantId || route.actor_id !== authority.principalId) continue;
    if (route.workspace_id && route.workspace_id !== authority.workspaceId) continue;

    if (route.source_kind !== "host" && route.source_kind !== "tenant_provider") {
      const policy = authority.platformRouteAuthorization;
      const policyExpiry = policy ? Date.parse(policy.expiresAt) : NaN;
      if (!policy || policy.tenantId !== authority.tenantId || policy.principalId !== authority.principalId ||
          policy.workspaceId !== authority.workspaceId || !Number.isFinite(policyExpiry) || policyExpiry <= now ||
          route.policy_id !== policy.policyId ||
          route.binding_policy_revision !== policy.policyRevision ||
          !policy.allowedRouteIds.includes(route.route_id) ||
          !policy.allowedIntents.includes(requirements.intent)) continue;
    }

    // 3. Expiry check
    if (route.expires_at) {
      const expiry = new Date(route.expires_at).getTime();
      if (!Number.isFinite(expiry) || expiry <= now) {
        continue;
      }
    }

    // 4. Freshness and staleness check
    const observedTime = Date.parse(route.observed_at);
    if (observedTime > now || now - observedTime > (requirements.maxStalenessMs ?? 15 * 60_000)) continue;
    if (requirements.preferredModelId && ![route.route_id, route.model_id, route.canonical_model_id,
      `${route.provider_id}/${route.model_id}`].includes(requirements.preferredModelId)) continue;

    // 7. Capability Floor Gate
    if (requirements.capabilityFloor) {
      const floor = requirements.capabilityFloor;

      // Required capabilities (unknown never satisfies; INV-03)
      if (floor.requiredCapabilities && floor.requiredCapabilities.length > 0) {
        if (!route.capabilities || !Array.isArray(route.capabilities)) {
          hadFloorExclusion = true;
          continue;
        }
        const hasAllCaps = floor.requiredCapabilities.every((cap: string) =>
          route.capabilities!.includes(cap)
        );
        if (!hasAllCaps) {
          hadFloorExclusion = true;
          continue;
        }
      }

      // Min tier
      if (floor.minTier) {
        const routeTierRank = route.tier_class ? TIER_ORDER[route.tier_class] ?? -1 : -1;
        const requiredTierRank = TIER_ORDER[floor.minTier] ?? 0;
        if (routeTierRank < requiredTierRank) {
          hadFloorExclusion = true;
          continue;
        }
      }

      // Min context window (unknown context window never satisfies floor; INV-03)
      if (floor.minContextWindow !== undefined) {
        if (!route.context_window || route.context_window < floor.minContextWindow) {
          hadFloorExclusion = true;
          continue;
        }
      }

      // Required modalities
      if (floor.requiredModalities && floor.requiredModalities.length > 0) {
        if (!route.modalities || !Array.isArray(route.modalities)) {
          hadFloorExclusion = true;
          continue;
        }
        const hasAllModalities = floor.requiredModalities.every((m: string) =>
          route.modalities!.includes(m)
        );
        if (!hasAllModalities) {
          hadFloorExclusion = true;
          continue;
        }
      }
    }

    eligibleCandidates.push(route);
  }

  // If no candidates survived, determine precise terminal state
  if (eligibleCandidates.length === 0) {
    if (hadFloorExclusion) {
      return {
        state: "activation_required",
        capability: requirements.intent,
        reason: `Discovered routes cannot satisfy the required capability floor for intent '${requirements.intent}'. An advanced provider connection is required.`,
      };
    }

    return {
      state: "unavailable",
      reason: `No healthy, authorized model route currently available for intent '${requirements.intent}'.`,
    };
  }

  const rank = (a: ModelRoute, b: ModelRoute): number => {
    const matches = (r: ModelRoute) => Boolean(requirements.preferredModelId) && [r.route_id, r.model_id, r.canonical_model_id,
      `${r.provider_id}/${r.model_id}`].includes(requirements.preferredModelId);
    return Number(matches(b)) - Number(matches(a)) ||
      (TIER_ORDER[b.tier_class || ""] ?? -1) - (TIER_ORDER[a.tier_class || ""] ?? -1);
  };
  // Active host is a preference, never a conversion from host transport to API transport.
  const hosts = eligibleCandidates.filter(r => r.source_kind === "host").sort((a, b) =>
    Number(b.host_adapter === authority.activeHost) - Number(a.host_adapter === authority.activeHost) || rank(a, b));
  if (hosts[0]) return { state: "resolved_host", route: hosts[0], handoffRequired: true };

  const connected = eligibleCandidates.filter(r => r.source_kind === "tenant_provider").sort(rank);
  const platform = eligibleCandidates.filter(r => r.source_kind !== "tenant_provider").sort(rank);
  return { state: "resolved_provider", route: connected[0] || platform[0] };
}

/** Structural evidence gate; scope and policy must still be checked by the resolver. */
export function isVerifiedModelRoute(route: ModelRoute): boolean {
  if (!route.tenant_id || !route.actor_id || !route.connection_id || !route.execution_binding_id ||
      !route.model_id || !route.route_id || route.status !== "ready" ||
      route.authorization_state !== "authorized" || route.attestation_level !== "server_verified" ||
      route.health_status !== "healthy" || !Number.isFinite(Date.parse(route.observed_at))) return false;
  if (route.source_kind === "host") return !!route.host_adapter && route.execution_mode === "host_execution";
  if (route.source_kind === "tenant_provider") return !!route.host_adapter && route.execution_mode === "direct_inference" &&
    route.execution_transport !== "workers_ai_binding";
  // `platform_free` is a contract-valid source kind for a zero-cost platform
  // model. Omitting it made every free catalog route structurally unverifiable.
  // Admitting it here grants no authority: `resolveConnectedModelRoute` still
  // requires an explicit platform policy grant for every non-host, non-tenant
  // route.
  return (route.source_kind === "platform_managed" || route.source_kind === "platform_provider" ||
    route.source_kind === "platform_free") &&
    (route.execution_mode === "direct_inference" || route.execution_mode === "platform_gateway");
}
