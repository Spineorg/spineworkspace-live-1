import {
  compiledIdentityProjectId,
  parseEffectiveConfigJson,
  verifyPinnedSha,
  type ParsedEffectiveConfigBundle,
} from "@spineworkspace/config-fabric";

import { EMBEDDED_EFFECTIVE_CONFIG_BY_ENV } from "./generated/effective-config-embedded";

export type EffectiveConfigAuthority = "legacy" | "compiled";

export type EffectiveConfigBootState = {
  status: "unconfigured" | "loaded" | "mismatch" | "failed";
  authority: EffectiveConfigAuthority;
  bundle?: ParsedEffectiveConfigBundle;
  mismatch?: string;
};

let bootState: EffectiveConfigBootState | null = null;

export type EffectiveConfigBootEnv = {
  EFFECTIVE_CONFIG_JSON?: string;
  EFFECTIVE_CONFIG_KV?: KVNamespace;
  ENV_CONFIG_SHA?: string;
  EFFECTIVE_CONFIG_SHA?: string;
  EFFECTIVE_CONFIG_AUTHORITY?: string;
  EFFECTIVE_CONFIG_USE_EMBEDDED?: string;
  ENVIRONMENT?: string;
};

const BOOT_KV_KEY = "bundle";

function resolveAuthority(env: EffectiveConfigBootEnv): EffectiveConfigAuthority {
  const raw = (env.EFFECTIVE_CONFIG_AUTHORITY ?? "legacy").toLowerCase();
  return raw === "compiled" ? "compiled" : "legacy";
}

function embeddedBundleFor(environment: string | undefined): string | null {
  const lane = (environment ?? "test").toLowerCase();
  const key = lane === "production" ? "prod" : lane;
  return EMBEDDED_EFFECTIVE_CONFIG_BY_ENV[key] ?? EMBEDDED_EFFECTIVE_CONFIG_BY_ENV.test ?? null;
}

async function loadBundleJson(env: EffectiveConfigBootEnv): Promise<string | null> {
  if (env.EFFECTIVE_CONFIG_JSON) {
    return env.EFFECTIVE_CONFIG_JSON;
  }
  if (env.EFFECTIVE_CONFIG_KV) {
    return await env.EFFECTIVE_CONFIG_KV.get(BOOT_KV_KEY);
  }
  if ((env.EFFECTIVE_CONFIG_USE_EMBEDDED ?? "").toLowerCase() === "true") {
    return embeddedBundleFor(env.ENVIRONMENT);
  }
  return null;
}

export async function ensureEffectiveConfigBoot(
  env: EffectiveConfigBootEnv
): Promise<EffectiveConfigBootState> {
  if (bootState) {
    return bootState;
  }

  const authority = resolveAuthority(env);
  const json = await loadBundleJson(env);

  if (!json) {
    bootState = {
      status: authority === "compiled" ? "failed" : "unconfigured",
      authority,
      mismatch: authority === "compiled" ? "missing_effective_config_bundle" : undefined,
    };
    return bootState;
  }

  try {
    const bundle = parseEffectiveConfigJson(json);
    const pin = verifyPinnedSha(bundle.provenance, {
      envConfigSha: env.ENV_CONFIG_SHA,
      effectiveConfigSha: env.EFFECTIVE_CONFIG_SHA,
    });

    if (!pin.ok) {
      bootState = {
        status: "mismatch",
        authority,
        bundle,
        mismatch: `${pin.field}: expected ${pin.expected} got ${pin.actual}`,
      };
      return bootState;
    }

    bootState = { status: "loaded", authority, bundle };
    return bootState;
  } catch (err) {
    bootState = {
      status: "failed",
      authority,
      mismatch: err instanceof Error ? err.message : "parse_failed",
    };
    return bootState;
  }
}

export function getEffectiveConfigBootState(): EffectiveConfigBootState | null {
  return bootState;
}

/** Shadow: log mismatch but continue. Compiled authority: block traffic. */
export function effectiveConfigBootBlocksTraffic(state: EffectiveConfigBootState): boolean {
  if (state.authority !== "compiled") {
    return false;
  }
  return state.status === "failed" || state.status === "mismatch";
}

export function resetEffectiveConfigBootForTests(): void {
  bootState = null;
}

/** Compiled authority overrides Wrangler vars when boot loaded. */
export function resolveIdentityProjectIdForRuntime(
  env: EffectiveConfigBootEnv & { AUTH_PROVIDER_PROJECT_ID?: string; DESCOPE_PROJECT_ID?: string },
): string | undefined {
  const state = bootState;
  if (state?.authority === "compiled" && state.status === "loaded" && state.bundle) {
    const fromBundle = compiledIdentityProjectId(state.bundle);
    if (fromBundle) return fromBundle;
  }
  return env.AUTH_PROVIDER_PROJECT_ID ?? env.DESCOPE_PROJECT_ID;
}

/** @deprecated use resolveIdentityProjectIdForRuntime */
export function resolveDescopeProjectIdForRuntime(
  env: EffectiveConfigBootEnv & { DESCOPE_PROJECT_ID?: string },
): string | undefined {
  return resolveIdentityProjectIdForRuntime(env);
}
