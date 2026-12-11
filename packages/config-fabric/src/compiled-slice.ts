import type { ParsedEffectiveConfigBundle } from "./load-effective-config.ts";

function effectiveRecord(bundle: ParsedEffectiveConfigBundle): Record<string, unknown> {
  return bundle.config.effective as Record<string, unknown>;
}

/** Identity adapter id from compiled effective config (YAML value, not a code import). */
export function compiledIdentityAdapterId(bundle: ParsedEffectiveConfigBundle): string | undefined {
  const wiring = effectiveRecord(bundle).infra_tool_wiring as
    | { identity?: { adapter?: string } }
    | undefined;
  const fromWiring = wiring?.identity?.adapter;
  if (fromWiring) return fromWiring;
  const legacy = (effectiveRecord(bundle).identity as { descope?: { projectId?: string } } | undefined)
    ?.descope;
  return legacy ? "descope" : undefined;
}

/** Auth provider project id from compiled effective config. */
export function compiledIdentityProjectId(bundle: ParsedEffectiveConfigBundle): string {
  const wiring = effectiveRecord(bundle).infra_tool_wiring as
    | { identity?: { projectId?: string } }
    | undefined;
  const wired = wiring?.identity?.projectId;
  if (wired && wired.trim()) {
    const m = wired.trim().match(/^\$\{([A-Z][A-Z0-9_]*)\}$/);
    if (m) {
      const fromVars = bundle.config.deploymentVars[m[1]];
      if (fromVars) return fromVars;
    }
    if (!wired.startsWith("${")) return wired;
  }
  const fromEffective = (
    effectiveRecord(bundle).identity as { descope?: { projectId?: string } } | undefined
  )?.descope?.projectId;
  return (
    fromEffective ??
    bundle.config.deploymentVars.AUTH_PROVIDER_PROJECT_ID ??
    bundle.config.deploymentVars.DESCOPE_PROJECT_ID ??
    ""
  );
}

/** @deprecated use compiledIdentityProjectId */
export function compiledDescopeProjectId(bundle: ParsedEffectiveConfigBundle): string {
  return compiledIdentityProjectId(bundle);
}

export function compiledGatewayPublicUrl(bundle: ParsedEffectiveConfigBundle): string {
  const services = effectiveRecord(bundle).services as
    | Record<string, { url?: string; host?: string }>
    | undefined;
  const fromService = services?.gateway?.url;
  return fromService ?? bundle.config.deploymentVars.GATEWAY_URL ?? "";
}
