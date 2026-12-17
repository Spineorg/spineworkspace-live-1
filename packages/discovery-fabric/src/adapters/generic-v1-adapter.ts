import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { HostDiscoveryAdapter, HostDiscoveryAdapterContext } from "../host-discovery-adapter.ts";
import { loadSemanticMap, normalizeImplementation } from "../semantic-normalize.ts";
import type { DiscoverySnapshot } from "../schemas/discovery-snapshot.ts";

type DiscoveredEntity = DiscoverySnapshot["spec"]["tools"][number];

function installationRoot(ctx: HostDiscoveryAdapterContext): string {
  const key = ctx.hostManifest.spec.inspection?.installationRootSignal ?? "installationRoot";
  const fromSignals = ctx.installationSignals[key];
  if (!fromSignals) {
    throw new Error(`installation signal "${key}" is required for generic-v1 inspection`);
  }
  return fromSignals;
}

function readJsonFile(path: string): unknown {
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, "utf8")) as unknown;
}

function mcpServersFromConfig(raw: unknown): string[] {
  if (!raw || typeof raw !== "object") return [];
  const obj = raw as Record<string, unknown>;
  const servers = obj.mcpServers ?? obj.servers;
  if (!servers || typeof servers !== "object") return [];
  return Object.keys(servers as Record<string, unknown>).sort();
}

export const genericV1DiscoveryAdapter: HostDiscoveryAdapter = {
  manifestId: "discovery-adapters/generic-v1",

  async discoverHost(ctx) {
    return {
      host: {
        id: ctx.hostManifest.spec.hostRef,
        kind: "host",
        name: ctx.hostManifest.metadata.id,
      },
    };
  },

  async discoverTools() {
    return { tools: [], mappings: [] };
  },

  async discoverMcp(ctx) {
    const root = installationRoot(ctx);
    const probes = ctx.hostManifest.spec.inspection?.fileProbes ?? [];
    const mcpProbes = probes.filter((p) => p.surface === "mcp");
    const entities: DiscoveredEntity[] = [];
    const mappings: DiscoverySnapshot["spec"]["mappings"] = [];
    const semanticMap = loadSemanticMap(ctx.configRoot);

    for (const probe of mcpProbes) {
      const raw = readJsonFile(join(root, probe.relativePath));
      if (!raw) continue;
      for (const serverName of mcpServersFromConfig(raw)) {
        const implementationId = `mcp.${serverName}`;
        entities.push({ id: implementationId, kind: "mcp", name: serverName, raw: { probeId: probe.id } });
        mappings.push(normalizeImplementation(implementationId, "mcp", semanticMap));
      }
    }

    return { mcp: entities, mappings };
  },

  async discoverPlugins() {
    return { plugins: [], mappings: [] };
  },

  async discoverSkills() {
    return { skills: [], mappings: [] };
  },

  async discoverAgents() {
    return { agents: [], mappings: [] };
  },

  async discoverModels() {
    return { models: [], mappings: [] };
  },

  async discoverWorkflows() {
    return { workflows: [], mappings: [] };
  },
};
