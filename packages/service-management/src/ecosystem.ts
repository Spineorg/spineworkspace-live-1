import mcpRegistryJson from "../../../config/mcp/registry.json";
import pluginRegistryJson from "../../../plugins/registry.json";
import connectorsRegistryJson from "../../../config/connectors/registry.json";
import skillsRegistryJson from "../../../config/skills/registry.json";
import agentsRegistryJson from "../../../config/agents/registry.json";
import infraEstateJson from "../../../config/infrastructure/estate.json";

export interface McpControlPlaneServer {
  id: string;
  registryIdentifier: string;
  title: string;
  servicePath: string;
  serverManifestPath: string;
  exposure: string;
  profile: string;
  publiclyExposed: boolean;
  runtime: string;
  portability: string;
  transport: string;
  endpoint: string | null;
  authScheme: string;
  ratifiedToolCount: number | null;
  observation: string;
}

export interface HostPluginSummary {
  id: string;
  name: string;
  displayName: string;
  hostFamily: string;
  transport: string;
  installFormat: string;
  directory: string;
  mcpServerKey: string;
  endpoint: string;
  observation: string;
  published: boolean;
}

export interface McpControlPlaneRegistry {
  version: string;
  observation: "declared_only";
  publicServerKey: string;
  publicEndpoint: string;
  ratifiedPublicToolCount: number;
  externalGlobalServerCount: number;
  servers: McpControlPlaneServer[];
  hostPlugins: HostPluginSummary[];
}

export interface InfraRegistriesSummary {
  version: "spine-infra-registries.v1";
  observation: "declared_only";
  primaryRuntime: string;
  fortressDatabase: string;
  identity: string;
  operationalStores: string[];
  estate: {
    applications: number;
    portableSurfaces: number;
    supplementaryApps: number;
    services: number;
    repositories: number;
  };
  mcp: {
    firstPartyServers: number;
    publicEdgeServers: number;
    internalServers: number;
    ratifiedPublicTools: number;
    externalGlobalServers: number;
  };
  plugins: {
    hostPlugins: number;
    publishedCount: number;
  };
  connectors: {
    governedConnectors: number;
    mappingOnlyProviders: number;
    providerBindingsTotal: number;
    discoveredObjectModelsTotal: number;
    liveConnectionsObserved: number;
    rovoBound: boolean;
  };
  skills: {
    governedAgentSkills: number;
    agentSkillBindings: number;
    runtimeSubstrateSkills: number;
    runtimeSkillPacks: number;
    totalSkillsAcrossPlanes: number;
  };
  agents: {
    canonicalAgents: number;
    coordinator: number;
    domain: number;
    platform: number;
    externalRuntimeAgents: number;
    selfApprovalBlocked: boolean;
  };
}

/** Declared MCP servers and AI host plugins from canonical repository registries. Nothing here implies live deployment. */
export function getMcpControlPlaneRegistry(): McpControlPlaneRegistry {
  const servers: McpControlPlaneServer[] = mcpRegistryJson.firstPartyServers.map((server) => ({
    id: server.id,
    registryIdentifier: server.registryIdentifier,
    title: server.title,
    servicePath: server.servicePath,
    serverManifestPath: server.serverManifestPath,
    exposure: server.exposure,
    profile: server.profile,
    publiclyExposed: server.publiclyExposed,
    runtime: server.runtime,
    portability: server.portability,
    transport: server.transport,
    endpoint: server.endpoint,
    authScheme: server.authScheme,
    ratifiedToolCount: server.ratifiedToolCount,
    observation: server.observation,
  }));

  const hostPlugins: HostPluginSummary[] = pluginRegistryJson.plugins.map((plugin) => ({
    id: plugin.id,
    name: plugin.name,
    displayName: plugin.displayName,
    hostFamily: plugin.hostFamily,
    transport: plugin.transport,
    installFormat: plugin.installFormat,
    directory: plugin.directory,
    mcpServerKey: plugin.mcpServerKey,
    endpoint: plugin.endpoint,
    observation: plugin.observation,
    published: plugin.published,
  }));

  return {
    version: mcpRegistryJson.version,
    observation: "declared_only",
    publicServerKey: mcpRegistryJson.invariants.publicServerKey,
    publicEndpoint: mcpRegistryJson.invariants.publicEndpoint,
    ratifiedPublicToolCount: mcpRegistryJson.invariants.ratifiedPublicToolCount,
    externalGlobalServerCount: mcpRegistryJson.externalRegistryRefs.globalMcpRegistry.declaredServerCount,
    servers,
    hostPlugins,
  };
}

/** Unified Phase 0/1 declared control-plane registry inventory across MCP, plugins, connectors, skills, agents, and infra estate. */
export function getInfraRegistriesSummary(): InfraRegistriesSummary {
  const publicEdgeServers = mcpRegistryJson.firstPartyServers.filter((s) => s.publiclyExposed).length;
  const internalServers = mcpRegistryJson.firstPartyServers.length - publicEdgeServers;
  const publishedCount = pluginRegistryJson.plugins.filter((p) => p.published).length;

  return {
    version: "spine-infra-registries.v1",
    observation: "declared_only",
    primaryRuntime: infraEstateJson.primaryRuntime,
    fortressDatabase: infraEstateJson.fortressDatabase,
    identity: infraEstateJson.identity,
    operationalStores: [...infraEstateJson.operationalStores],
    estate: {
      applications: infraEstateJson.applications.length,
      portableSurfaces: infraEstateJson.portableSurfaces.length,
      supplementaryApps: infraEstateJson.supplementaryApps.length,
      services: infraEstateJson.services.length,
      repositories: infraEstateJson.repositories.length,
    },
    mcp: {
      firstPartyServers: mcpRegistryJson.firstPartyServers.length,
      publicEdgeServers,
      internalServers,
      ratifiedPublicTools: mcpRegistryJson.invariants.ratifiedPublicToolCount,
      externalGlobalServers: mcpRegistryJson.externalRegistryRefs.globalMcpRegistry.declaredServerCount,
    },
    plugins: {
      hostPlugins: pluginRegistryJson.plugins.length,
      publishedCount,
    },
    connectors: {
      governedConnectors: connectorsRegistryJson.summary.governedConnectors,
      mappingOnlyProviders: connectorsRegistryJson.summary.mappingOnlyProviders,
      providerBindingsTotal: connectorsRegistryJson.summary.providerBindingsTotal,
      discoveredObjectModelsTotal: connectorsRegistryJson.summary.discoveredObjectModelsTotal,
      liveConnectionsObserved: connectorsRegistryJson.summary.liveConnectionsObserved,
      rovoBound: connectorsRegistryJson.summary.rovoBound,
    },
    skills: {
      governedAgentSkills: skillsRegistryJson.summary.governedAgentSkills,
      agentSkillBindings: skillsRegistryJson.summary.agentSkillBindings,
      runtimeSubstrateSkills: skillsRegistryJson.summary.runtimeSubstrateSkills,
      runtimeSkillPacks: skillsRegistryJson.summary.runtimeSkillPacks,
      totalSkillsAcrossPlanes: skillsRegistryJson.summary.totalSkillsAcrossPlanes,
    },
    agents: {
      canonicalAgents: agentsRegistryJson.summary.canonicalAgents,
      coordinator: agentsRegistryJson.summary.families.coordinator,
      domain: agentsRegistryJson.summary.families.domain,
      platform: agentsRegistryJson.summary.families.platform,
      externalRuntimeAgents: agentsRegistryJson.summary.externalRuntimeAgents,
      selfApprovalBlocked: agentsRegistryJson.invariants.selfApprovalBlocked,
    },
  };
}
