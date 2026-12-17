import type { HostManifest } from "./schemas/host-manifest.ts";
import type { HostInstallation } from "./schemas/host-installation.ts";
import type { DiscoverySnapshot } from "./schemas/discovery-snapshot.ts";

export type HostDiscoveryAdapterContext = {
  installation: HostInstallation;
  hostManifest: HostManifest;
  discoverySessionId: string;
  configRoot: string;
  /** Installation-scoped signals (e.g. filesystem root) — not principal identity. */
  installationSignals: Record<string, string>;
};

export type HostDiscoverySurfaceSlice = Pick<
  DiscoverySnapshot["spec"],
  "host" | "tools" | "mcp" | "plugins" | "skills" | "agents" | "models" | "workflows" | "mappings"
>;

/**
 * Generic host discovery contract. Adapter availability is manifest/registry driven —
 * engines must not branch on host vendor strings.
 */
export interface HostDiscoveryAdapter {
  readonly manifestId: string;
  discoverHost(ctx: HostDiscoveryAdapterContext): Promise<Pick<HostDiscoverySurfaceSlice, "host">>;
  discoverTools(ctx: HostDiscoveryAdapterContext): Promise<Pick<HostDiscoverySurfaceSlice, "tools" | "mappings">>;
  discoverMcp(ctx: HostDiscoveryAdapterContext): Promise<Pick<HostDiscoverySurfaceSlice, "mcp" | "mappings">>;
  discoverPlugins(ctx: HostDiscoveryAdapterContext): Promise<Pick<HostDiscoverySurfaceSlice, "plugins" | "mappings">>;
  discoverSkills(ctx: HostDiscoveryAdapterContext): Promise<Pick<HostDiscoverySurfaceSlice, "skills" | "mappings">>;
  discoverAgents(ctx: HostDiscoveryAdapterContext): Promise<Pick<HostDiscoverySurfaceSlice, "agents" | "mappings">>;
  discoverModels(ctx: HostDiscoveryAdapterContext): Promise<Pick<HostDiscoverySurfaceSlice, "models" | "mappings">>;
  discoverWorkflows(ctx: HostDiscoveryAdapterContext): Promise<Pick<HostDiscoverySurfaceSlice, "workflows" | "mappings">>;
}

export type HostDiscoveryAdapterRegistry = Record<string, HostDiscoveryAdapter>;
