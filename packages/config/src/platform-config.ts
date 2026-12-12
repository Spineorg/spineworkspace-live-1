import { readFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { parse as parseYaml } from "yaml";

import {
  bindingsToDeploymentEnvVars,
  loadPlatformBindingsDocument,
  resolvePlatformBindings,
} from "./platform-bindings.ts";
import { expandResourceTypeInstances } from "./expand-config-fabric.ts";

export type PlatformConfigDocument = Record<string, unknown>;

export type ResolvePlatformConfigurationInput = {
  /** e.g. test, dev, prod — loads config/environments/<name>.yaml */
  spineEnv?: string;
  /** Explicit environment file, e.g. config/environments/test.yaml */
  spineConfigPath?: string;
  deployment?: string;
  service?: string;
  /** Merged last (runtime-safe overrides) */
  runtimeOverrides?: PlatformConfigDocument;
  /** Repo root containing config/ — auto-detected when omitted */
  configRoot?: string;
};

export type ResolvedPlatformConfiguration = {
  effective: PlatformConfigDocument;
  layers: string[];
  bootstrap: { spineEnv?: string; spineConfigPath?: string; deployment?: string; service?: string };
};

function packageRootFromModuleUrl(): string | null {
  const url = import.meta.url;
  if (typeof url !== "string" || url.length === 0) return null;
  try {
    return resolve(dirname(fileURLToPath(url)), "../../..");
  } catch {
    return null;
  }
}

export function findPlatformConfigRoot(startDir = process.cwd()): string {
  let dir = resolve(startDir);
  for (let i = 0; i < 12; i += 1) {
    if (existsSync(join(dir, "config", "base.yaml"))) {
      return dir;
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  // Monorepo package may resolve from packages/config/dist or src (Node only — Workers omit import.meta.url).
  const fromPackage = packageRootFromModuleUrl();
  if (fromPackage && existsSync(join(fromPackage, "config", "base.yaml"))) {
    return fromPackage;
  }
  throw new Error(
    "Platform config root not found (expected config/base.yaml). Set configRoot or run from repo root."
  );
}

function loadYamlFile(path: string): PlatformConfigDocument {
  const raw = readFileSync(path, "utf8");
  const doc = parseYaml(raw);
  if (doc === null || typeof doc !== "object" || Array.isArray(doc)) {
    throw new Error(`Expected YAML mapping at ${path}`);
  }
  return doc as PlatformConfigDocument;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Later keys override earlier; arrays replace (no concat). */
export function deepMerge(
  base: PlatformConfigDocument,
  overlay: PlatformConfigDocument
): PlatformConfigDocument {
  const out: PlatformConfigDocument = { ...base };
  for (const [key, value] of Object.entries(overlay)) {
    const existing = out[key];
    if (isPlainObject(existing) && isPlainObject(value)) {
      out[key] = deepMerge(existing, value);
    } else {
      out[key] = value;
    }
  }
  return out;
}

type TemplateContext = {
  env: { name?: string; deploy?: string; lane?: string };
  domain: { root?: string; protocol?: string };
};

/** Interpolate ${env.deploy}, ${domain.root}, ${domain.protocol} in host templates. */
export function renderHostTemplate(template: string, ctx: TemplateContext): string {
  const deploy = ctx.env.deploy ?? "";
  const root = ctx.domain.root ?? "spineworkspace.com";
  const protocol = ctx.domain.protocol ?? "https";

  let host = template
    .replaceAll("${domain.root}", root)
    .replaceAll("${domain.protocol}", protocol)
    .replaceAll("${env.name}", ctx.env.name ?? "");

  if (deploy === "") {
    host = host.replaceAll("${env.deploy}.", "").replaceAll(".${env.deploy}", "").replaceAll("${env.deploy}", "");
  } else {
    host = host.replaceAll("${env.deploy}", deploy);
  }

  // Collapse accidental double dots from empty deploy removal
  return host.replace(/\.\.+/g, ".").replace(/^\./, "").replace(/\.$/, "");
}

export function serviceUrl(protocol: string, host: string): string {
  const normalized = protocol.endsWith(":") ? protocol.slice(0, -1) : protocol;
  return `${normalized}://${host}`;
}

const PRODUCT_PUBLIC_ROOT = "spineworkspace.com";
const RETIRED_PUBLIC_ROOTS = ["integratewise.ai"] as const;

function hostnameFromHostOrUrl(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed || trimmed.includes("${")) return null;
  if (trimmed.includes("://")) {
    try {
      return new URL(trimmed).hostname;
    } catch {
      return null;
    }
  }
  const host = trimmed.split("/")[0]?.split(":")[0];
  return host && host.includes(".") ? host : null;
}

function isLocalDevHostname(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname.endsWith(".localhost");
}

function isOwnedProductHostname(hostname: string): boolean {
  return /^(gateway|spine|mcp|app|auth|platform|govern|projection|context-fetch|activation)\./i.test(
    hostname
  );
}

/** Public product hosts compile under spineworkspace.com. integratewise.ai is retired. */
export function assertPublicProductHosts(config: PlatformConfigDocument): void {
  const root = (
    ((config.domain as { root?: string } | undefined)?.root ?? PRODUCT_PUBLIC_ROOT) ||
    PRODUCT_PUBLIC_ROOT
  ).toLowerCase();
  const offenders: string[] = [];

  const visit = (value: unknown): void => {
    if (typeof value === "string") {
      const hostname = hostnameFromHostOrUrl(value)?.toLowerCase();
      if (!hostname || isLocalDevHostname(hostname)) return;
      const retired = RETIRED_PUBLIC_ROOTS.some(
        (domain) => hostname === domain || hostname.endsWith(`.${domain}`)
      );
      const ownedOffRoot =
        isOwnedProductHostname(hostname) && hostname !== root && !hostname.endsWith(`.${root}`);
      if (retired || ownedOffRoot) offenders.push(hostname);
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    if (isPlainObject(value)) {
      for (const item of Object.values(value)) visit(item);
    }
  };

  visit(config.services);
  visit(config.service_endpoints);
  visit((config.bindings as { resolved?: unknown } | undefined)?.resolved);

  if (offenders.length > 0) {
    const unique = [...new Set(offenders)];
    throw new Error(
      `Public product hosts must be under ${root} (never integratewise.ai): ${unique.join(", ")}`
    );
  }
}

/** Materialize `services.*.url` and gateway `service.routes` auth hosts from templates. */
export function materializeServiceHostsOnly(config: PlatformConfigDocument): PlatformConfigDocument {
  return materializeServiceHosts(config);
}

function materializeEndpointHost(
  entry: Record<string, unknown>,
  ctx: TemplateContext
): Record<string, unknown> {
  const template =
    (typeof entry.hostTemplate === "string" && entry.hostTemplate) ||
    (typeof entry.host === "string" && entry.host.includes("${") ? entry.host : undefined);
  if (!template) return entry;
  return { ...entry, host: renderHostTemplate(template, ctx) };
}

function materializeServiceHosts(config: PlatformConfigDocument): PlatformConfigDocument {
  const env = (config.env as TemplateContext["env"]) ?? {};
  const domain = (config.domain as TemplateContext["domain"]) ?? {};
  const ctx: TemplateContext = { env, domain };
  const protocol = domain.protocol ?? "https";
  let next: PlatformConfigDocument = config;

  const services = config.services;
  if (isPlainObject(services)) {
    const nextServices: Record<string, unknown> = { ...services };
    for (const [key, entry] of Object.entries(services)) {
      if (!isPlainObject(entry)) continue;
      const hostTemplate = entry.hostTemplate;
      if (typeof hostTemplate !== "string") continue;
      const host = renderHostTemplate(hostTemplate, ctx);
      nextServices[key] = {
        ...entry,
        host,
        url: serviceUrl(protocol, host),
      };
    }
    next = { ...next, services: nextServices };
  }

  const serviceBlock = next.service;
  if (isPlainObject(serviceBlock)) {
    const routes = serviceBlock.routes;
    if (isPlainObject(routes)) {
      const nextRoutes: Record<string, unknown> = { ...routes };
      for (const [routeKey, routeVal] of Object.entries(routes)) {
        if (typeof routeVal === "string" && routeVal.includes("${")) {
          nextRoutes[routeKey] = renderHostTemplate(routeVal, ctx);
          if (routeKey.endsWith("HostTemplate")) {
            const hostKey = routeKey.replace(/Template$/, "");
            const host = nextRoutes[routeKey] as string;
            nextRoutes[hostKey] = host;
            nextRoutes[`${hostKey}Url`] = serviceUrl(protocol, host);
          }
        }
      }
      next = { ...next, service: { ...serviceBlock, routes: nextRoutes } };
    }
  }

  const endpoints = next.service_endpoints;
  if (Array.isArray(endpoints)) {
    next = {
      ...next,
      service_endpoints: endpoints.map((entry) =>
        isPlainObject(entry) ? materializeEndpointHost(entry, ctx) : entry
      ),
    };
  }

  return next;
}

export function resolveEnvironmentFile(
  configRoot: string,
  input: Pick<ResolvePlatformConfigurationInput, "spineEnv" | "spineConfigPath">
): { path: string; spineEnv: string } {
  if (input.spineConfigPath) {
    const path = resolve(configRoot, input.spineConfigPath);
    if (!existsSync(path)) {
      throw new Error(`SPINE_CONFIG file not found: ${path}`);
    }
    const name = input.spineEnv ?? path.split("/").pop()?.replace(/\.yaml$/, "") ?? "custom";
    return { path, spineEnv: name };
  }

  const spineEnv = input.spineEnv ?? process.env.SPINE_ENV ?? process.env.CONFIG_LANE;
  if (!spineEnv) {
    throw new Error("Bootstrap requires SPINE_ENV, CONFIG_LANE, or spineEnv / SPINE_CONFIG / spineConfigPath");
  }

  const path = join(configRoot, "config", "environments", `${spineEnv}.yaml`);
  if (!existsSync(path)) {
    throw new Error(`Unknown SPINE_ENV "${spineEnv}" — missing ${path}`);
  }
  return { path, spineEnv };
}

export function resolvePlatformConfiguration(
  input: ResolvePlatformConfigurationInput = {}
): ResolvedPlatformConfiguration {
  const configRoot = input.configRoot ?? findPlatformConfigRoot();
  const layers: string[] = [];

  const basePath = join(configRoot, "config", "base.yaml");
  let effective = loadYamlFile(basePath);
  layers.push("config/base.yaml");

  const platformConfigPath = join(configRoot, "config", "config.yaml");
  if (existsSync(platformConfigPath)) {
    effective = deepMerge(effective, loadYamlFile(platformConfigPath));
    layers.push("config/config.yaml");
  }

  const { path: envPath, spineEnv } = resolveEnvironmentFile(configRoot, input);
  effective = deepMerge(effective, loadYamlFile(envPath));
  layers.push(envPath.startsWith(configRoot) ? envPath.slice(configRoot.length + 1) : envPath);

  const deploymentName = input.deployment ?? process.env.CONFIG_DEPLOYMENT;
  if (deploymentName) {
    const deploymentPath = join(configRoot, "config", "deployments", `${deploymentName}.yaml`);
    if (!existsSync(deploymentPath)) {
      throw new Error(`Unknown deployment "${deploymentName}" — missing ${deploymentPath}`);
    }
    effective = deepMerge(effective, loadYamlFile(deploymentPath));
    layers.push(`config/deployments/${deploymentName}.yaml`);
  }

  if (input.service) {
    const servicePath = join(configRoot, "config", "services", `${input.service}.yaml`);
    if (!existsSync(servicePath)) {
      throw new Error(`Unknown service "${input.service}" — missing ${servicePath}`);
    }
    effective = deepMerge(effective, loadYamlFile(servicePath));
    layers.push(`config/services/${input.service}.yaml`);
  }

  if (input.runtimeOverrides) {
    effective = deepMerge(effective, input.runtimeOverrides);
    layers.push("runtimeOverrides");
  }

  effective = materializeServiceHosts(effective);

  const gatewayPath = join(configRoot, "config", "services", "gateway.yaml");
  if (existsSync(gatewayPath)) {
    effective = deepMerge(effective, loadYamlFile(gatewayPath));
    effective = materializeServiceHosts(effective);
  }

  const bindingsDoc = loadPlatformBindingsDocument(configRoot);
  const ruleRoot = deepMerge(effective, { url_literals: bindingsDoc.url_literals ?? {} });
  const bindings = resolvePlatformBindings(configRoot, ruleRoot, spineEnv);

  /** Behavioral fabric (config.yaml) — gateway consumer wiring; not overwritten by platform URL bindings. */
  const fabricGatewayBindings = (effective.bindings as { gateway?: Record<string, unknown> } | undefined)
    ?.gateway;

  effective = {
    ...effective,
    bindings: {
      ...(fabricGatewayBindings ? { gateway: fabricGatewayBindings } : {}),
      environmentPicker: bindings.environmentPicker,
      flags: bindings.flags,
      resolved: bindings.resolved,
      publicSites: bindings.publicSites,
      activeSpineEnv: spineEnv,
      pickerEntry: bindings.pickerForEnv,
    },
  };

  effective = expandResourceTypeInstances(effective);
  assertPublicProductHosts(effective);

  return {
    effective,
    layers: [...layers, "config/platform-bindings.yaml", "config/public-sites.yaml"],
    bootstrap: {
      spineEnv,
      spineConfigPath: input.spineConfigPath,
      deployment: deploymentName ?? input.deployment,
      service: input.service,
    },
  };
}

/** Map effective config to common Worker / Next deployment vars (generated artifact shape). */
export function toDeploymentEnvVars(
  resolved: ResolvedPlatformConfiguration
): Record<string, string> {
  const { effective } = resolved;
  const bindingsSlice = effective.bindings as
    | {
        resolved: Record<string, string>;
        publicSites: { activeEnv: string };
        environmentPicker: unknown[];
      }
    | undefined;

  const services = effective.services as Record<string, { url?: string }> | undefined;
  const gatewayUrl = bindingsSlice?.resolved?.gateway_url ?? services?.gateway?.url;
  const descopeProjectId = (effective.identity as { descope?: { projectId?: string } })?.descope
    ?.projectId;

  const vars: Record<string, string> = {};

  if (bindingsSlice?.resolved) {
    const doc = loadPlatformBindingsDocument(findPlatformConfigRoot());
    Object.assign(
      vars,
      bindingsToDeploymentEnvVars(
        {
          environmentPicker: (bindingsSlice.environmentPicker ?? []) as import("./platform-bindings.ts").EnvironmentPickerEntry[],
          flags: (bindingsSlice as { flags?: Record<string, boolean> }).flags ?? {},
          resolved: bindingsSlice.resolved,
          publicSites: bindingsSlice.publicSites as import("./public-sites-bridge.ts").PublicSitesBindings,
        },
        doc.deployment_env_map,
      ),
    );
  } else if (gatewayUrl) {
    vars.GATEWAY_URL = gatewayUrl;
    vars.IW_GATEWAY_URL = gatewayUrl;
    vars.NEXT_PUBLIC_GATEWAY_URL = gatewayUrl;
    vars.PLATFORM_API_BASE_URL = gatewayUrl;
  }

  if (descopeProjectId) {
    vars.DESCOPE_PROJECT_ID = descopeProjectId;
    vars.NEXT_PUBLIC_DESCOPE_PROJECT_ID = descopeProjectId;
  }
  const envName = (effective.env as { name?: string })?.name;
  if (envName) {
    vars.SPINE_ENV = resolved.bootstrap.spineEnv ?? envName;
    vars.ENVIRONMENT = envName;
  }
  return vars;
}
