import type { VerifiedPrincipal } from "./descope-auth";
import type { EffectiveConfigBootState } from "./effective-config-boot";

export type SessionContext = {
  principal: VerifiedPrincipal | null;
  hostAdapter?: string;
  effectiveConfig: EffectiveConfigBootState;
};

/**
 * Session resolution order (canon): identity → host adapter hint → compiled config slice.
 * Tenant-scoped data must attach only after principal is verified by the caller.
 */
export function buildSessionContext(input: {
  principal: VerifiedPrincipal | null;
  hostAdapter?: string;
  effectiveConfig: EffectiveConfigBootState;
}): SessionContext {
  return {
    principal: input.principal,
    hostAdapter: input.hostAdapter,
    effectiveConfig: input.effectiveConfig,
  };
}

export function lensProjectionFromCompiledConfig(
  state: EffectiveConfigBootState,
  label: string
): string | null {
  if (state.status !== "loaded" || !state.bundle?.config.lenses) {
    return null;
  }
  return state.bundle.config.lenses[label]?.projectionId ?? null;
}
