import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { parse } from "yaml";

import {
  DERIVED_DEPLOYMENT_ENV_KEYS,
  type CompiledUrlBindingKey,
} from "./compiled-url-binding-keys.ts";
import {
  resolveAllUrlRules,
  resolveFlags,
  type FlagSpec,
  type UrlRulesMap,
} from "./resolve-url-rules.ts";

export type PlatformConfigDocument = Record<string, unknown>;
import {
  resolvePublicSiteUrls,
  type PublicSitesBindings,
} from "./public-sites-bridge.ts";

export type EnvironmentPickerEntry = {
  spine_env: string;
  label: string;
  deployment: string;
  public_sites_env: string;
  note?: string;
};

export type PlatformBindingsDocument = {
  version: number;
  environment_picker?: EnvironmentPickerEntry[];
  flags?: Record<string, FlagSpec>;
  url_literals?: Record<string, Record<string, string>>;
  url_rules?: UrlRulesMap;
  deployment_env_map?: Record<string, string>;
};

export type PlatformBindingsSlice = {
  environmentPicker: EnvironmentPickerEntry[];
  flags: Record<string, boolean>;
  resolved: Record<string, string>;
  publicSites: PublicSitesBindings;
  pickerForEnv?: EnvironmentPickerEntry;
};

export function loadPlatformBindingsDocument(configRoot: string): PlatformBindingsDocument {
  const path = join(configRoot, "config", "platform-bindings.yaml");
  if (!existsSync(path)) {
    throw new Error(`Missing config/platform-bindings.yaml at ${configRoot}`);
  }
  const doc = parse(readFileSync(path, "utf8"));
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) {
    throw new Error("platform-bindings.yaml must be a mapping");
  }
  return doc as PlatformBindingsDocument;
}

export function resolvePlatformBindings(
  configRoot: string,
  /** Must include materialized service URLs + url_literals merged for rule refs. */
  ruleRoot: PlatformConfigDocument,
  spineEnv: string,
): PlatformBindingsSlice {
  const bindingsDoc = loadPlatformBindingsDocument(configRoot);
  const flags = resolveFlags(bindingsDoc.flags, process.env);

  const resolved = resolveAllUrlRules(
    bindingsDoc.url_rules,
    ruleRoot,
    spineEnv,
    flags,
    "platform-bindings.yaml url_rules",
    bindingsDoc.flags,
  );

  const picker = bindingsDoc.environment_picker ?? [];
  const pickerForEnv = picker.find((e) => e.spine_env === spineEnv);
  const publicSitesEnv =
    pickerForEnv?.public_sites_env ?? process.env.SPINE_PUBLIC_SITES_ENV ?? spineEnv;

  const publicSites = resolvePublicSiteUrls(configRoot, publicSitesEnv, process.env);

  return {
    environmentPicker: picker,
    flags,
    resolved,
    publicSites,
    pickerForEnv,
  };
}

export function bindingsToDeploymentEnvVars(
  bindings: PlatformBindingsSlice,
  deploymentEnvMap?: Record<string, string>,
): Record<string, string> {
  const map = deploymentEnvMap ?? {};
  const vars: Record<string, string> = {};
  for (const [ruleKey, envKey] of Object.entries(map)) {
    const value = bindings.resolved[ruleKey];
    if (value) vars[envKey] = value;
  }
  const gw = bindings.resolved.gateway_url ?? bindings.resolved.platform_api_url;
  if (gw) {
    vars.GATEWAY_URL = gw;
    vars.IW_GATEWAY_URL = gw;
    vars.NEXT_PUBLIC_GATEWAY_URL = gw;
    vars.NEXT_PUBLIC_IW_API_URL = gw;
  }
  const mcp = bindings.resolved.mcp_url;
  if (mcp) {
    vars.MCP_GATEWAY_URL = mcp;
    vars.IW_MCP_URL = mcp;
    vars.NEXT_PUBLIC_MCP_GATEWAY_URL = mcp;
  }
  const agent = bindings.resolved.agent_gateway_url;
  if (agent) {
    vars.AGENT_GATEWAY_URL = agent;
  }
  const auth = bindings.resolved.auth_url;
  if (auth) {
    vars.AUTH_ORIGIN = auth;
    vars.NEXT_PUBLIC_AUTH_ORIGIN = auth;
  }
  const web = bindings.resolved.web_url;
  if (web) {
    vars.WEB_APP_URL = web;
    vars.NEXT_PUBLIC_WEB_URL = web;
  }
  const platform = bindings.resolved.platform_url;
  if (platform) {
    vars.PLATFORM_ORIGIN = platform;
    vars.NEXT_PUBLIC_PLATFORM_URL = platform;
    vars.NEXT_PUBLIC_PLATFORM_ORIGIN = platform;
  }
  vars.SPINE_PUBLIC_SITES_ENV =
    bindings.pickerForEnv?.public_sites_env ?? process.env.SPINE_PUBLIC_SITES_ENV ?? "prod";

  const ps = bindings.publicSites;
  vars.SPINE_WORKSPACE_APEX = ps.spine_workspace_apex;
  vars.NEXT_PUBLIC_SPINE_WORKSPACE_APEX = ps.spine_workspace_apex;
  vars.SPINE_INNOVLABS_SITE = ps.spine_innovlabs_site;
  vars.NEXT_PUBLIC_SPINE_INNOVLABS_SITE = ps.spine_innovlabs_site;
  vars.SPINE_INNOVLABS_CANONICAL_URL = ps.spine_innovlabs_canonical_url;
  vars.NEXT_PUBLIC_SPINE_INNOVLABS_CANONICAL_URL = ps.spine_innovlabs_canonical_url;

  return vars;
}

/** Env keys required for strict compiled URL boot (compiler output alone). */
export function listStrictDeploymentEnvKeys(
  deploymentEnvMap: Record<string, string> = {},
): string[] {
  const keys = new Set<string>(Object.values(deploymentEnvMap));
  for (const derived of DERIVED_DEPLOYMENT_ENV_KEYS) {
    keys.add(derived);
  }
  return [...keys].sort();
}

export type { CompiledUrlBindingKey };
