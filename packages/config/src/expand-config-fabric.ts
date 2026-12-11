import { getConfigPath } from "./config-path.ts";
import type { PlatformConfigDocument } from "./platform-config.ts";

type TraitDef = Record<string, unknown>;
type ResourceTypeDef = { traits?: string[]; gate?: string; [key: string]: unknown };
type ComposableInstance = Record<string, unknown> & { resource_type?: string; gate?: string };

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function traitMap(cfg: PlatformConfigDocument): Record<string, TraitDef> {
  const raw = asRecord(getConfigPath(cfg, "traits"));
  if (!raw) return {};
  const traits: Record<string, TraitDef> = {};
  for (const [id, value] of Object.entries(raw)) {
    const def = asRecord(value);
    // A trait definition must be an object; non-object entries are dropped
    // rather than spread (a string would otherwise spread its characters).
    if (def) traits[id] = def;
  }
  return traits;
}

function resourceTypeMap(cfg: PlatformConfigDocument): Record<string, ResourceTypeDef> {
  const raw = getConfigPath(cfg, "resource_types");
  return (asRecord(raw) as Record<string, ResourceTypeDef>) ?? {};
}

function applyResourceType(
  row: unknown,
  types: Record<string, ResourceTypeDef>,
  traits: Record<string, TraitDef>,
): unknown {
  const inst = row as ComposableInstance;
  const rtId = inst.resource_type;
  if (typeof rtId !== "string" || !types[rtId]) return row;
  const rt = types[rtId];
  const { traits: traitIds, gate: typeGate, ...typeDefaults } = rt;
  const appliedTraits = (traitIds ?? []).map((id) => ({ id, ...(traits[id] ?? {}) }));
  const gate = inst.gate ?? typeGate;
  return {
    ...typeDefaults,
    ...inst,
    ...(gate ? { gate } : {}),
    ...(appliedTraits.length > 0 ? { effective_traits: appliedTraits } : {}),
  };
}

function expandArrayField(
  cfg: PlatformConfigDocument,
  key: string,
  types: Record<string, ResourceTypeDef>,
  traits: Record<string, TraitDef>,
): void {
  const list = getConfigPath(cfg, key);
  if (!Array.isArray(list)) return;
  (cfg as Record<string, unknown>)[key] = list.map((row) => applyResourceType(row, types, traits));
}

/**
 * Expand `resource_type` on composable instances into effective gate + trait stack (access policy only).
 * Does not resolve secret values — see `secure::` / `resolveSecretPointer`.
 */
export function expandResourceTypeInstances(cfg: PlatformConfigDocument): PlatformConfigDocument {
  const types = resourceTypeMap(cfg);
  const traits = traitMap(cfg);
  const out = structuredClone(cfg) as PlatformConfigDocument;

  for (const key of [
    "api_endpoints",
    "routes",
    "tools",
    "agents",
    "workflows",
    "skills",
    "connectors",
  ] as const) {
    expandArrayField(out, key, types, traits);
  }

  const mcp = asRecord(getConfigPath(out, "mcp"));
  if (mcp && Array.isArray(mcp.pool)) {
    mcp.pool = mcp.pool.map((row) => applyResourceType(row, types, traits));
    (out as Record<string, unknown>).mcp = mcp;
  }

  return out;
}
