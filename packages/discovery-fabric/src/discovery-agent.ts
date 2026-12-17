import { randomUUID } from "node:crypto";

import { resolveDiscoveryAdapter } from "./adapter-registry.ts";
import type { HostDiscoveryAdapterRegistry } from "./host-discovery-adapter.ts";
import { computeHostDiscoverySha } from "./host-discovery-sha.ts";
import { diffHostProfileCandidates, type HostProfileCandidateDiff } from "./candidate-diff.ts";
import { computeInstallationFingerprint } from "./installation-fingerprint.ts";
import { loadHostManifestById } from "./load-host-manifest.ts";
import { proposeHostProfileCandidate, loadLatestProposedCandidate } from "./propose-candidate.ts";
import type { HostDiscoveryAdapterContext } from "./host-discovery-adapter.ts";
import type { DiscoverySnapshot } from "./schemas/discovery-snapshot.ts";
import type { HostProfileCandidate } from "./schemas/host-profile-candidate.ts";
import { DISCOVERY_CONTRACT_VERSION } from "./constants.ts";
import { snapshotToHostProfileCandidate } from "./snapshot-to-candidate.ts";
import { validateDiscoverySnapshot } from "./validate-discovery.ts";

export type RunDiscoveryAgentInput = {
  configRoot: string;
  hostManifestId: string;
  installationId: string;
  installationSignals: Record<string, string>;
  adapterRegistry: HostDiscoveryAdapterRegistry;
  proposalsDir?: string;
  discoverySessionId?: string;
};

export type RunDiscoveryAgentResult = {
  snapshot: DiscoverySnapshot;
  candidate: HostProfileCandidate;
  hostDiscoverySha: string;
  diff: HostProfileCandidateDiff | null;
  proposal: ReturnType<typeof proposeHostProfileCandidate> | null;
};

function mergeMappings(
  slices: Array<{ mappings?: DiscoverySnapshot["spec"]["mappings"] }>,
): DiscoverySnapshot["spec"]["mappings"] {
  const byId = new Map<string, DiscoverySnapshot["spec"]["mappings"][number]>();
  for (const slice of slices) {
    for (const mapping of slice.mappings ?? []) {
      byId.set(mapping.implementationId, mapping);
    }
  }
  return [...byId.values()].sort((a, b) => a.implementationId.localeCompare(b.implementationId));
}

export async function runDiscoveryAgent(input: RunDiscoveryAgentInput): Promise<RunDiscoveryAgentResult> {
  const configRoot = input.configRoot;
  const hostManifest = loadHostManifestById(configRoot, input.hostManifestId);
  const adapter = resolveDiscoveryAdapter(input.adapterRegistry, hostManifest.spec.adapterRef);

  const fingerprint = computeInstallationFingerprint({
    hostManifestRef: hostManifest.metadata.id,
    installationId: input.installationId,
    signals: input.installationSignals,
  });

  const discoverySessionId = input.discoverySessionId ?? `ds_${randomUUID()}`;
  const observedAt = new Date().toISOString();

  const installation = {
    installationId: input.installationId,
    hostManifestRef: hostManifest.metadata.id,
    fingerprint,
    discoveredAt: observedAt,
  };

  const ctx: HostDiscoveryAdapterContext = {
    installation,
    hostManifest,
    discoverySessionId,
    configRoot,
    installationSignals: input.installationSignals,
  };

  const supported = new Set(hostManifest.spec.supportedSurfaces);
  const slices: Array<Partial<DiscoverySnapshot["spec"]>> = [];

  if (supported.has("host")) slices.push(await adapter.discoverHost(ctx));
  if (supported.has("tools")) slices.push(await adapter.discoverTools(ctx));
  if (supported.has("mcp")) slices.push(await adapter.discoverMcp(ctx));
  if (supported.has("plugins")) slices.push(await adapter.discoverPlugins(ctx));
  if (supported.has("skills")) slices.push(await adapter.discoverSkills(ctx));
  if (supported.has("agents")) slices.push(await adapter.discoverAgents(ctx));
  if (supported.has("models")) slices.push(await adapter.discoverModels(ctx));
  if (supported.has("workflows")) slices.push(await adapter.discoverWorkflows(ctx));

  const snapshotRaw: DiscoverySnapshot = {
    apiVersion: "spineworkspace.io/v1",
    kind: "DiscoverySnapshot",
    metadata: {
      id: hostManifest.metadata.id,
      version: hostManifest.metadata.version,
      owner: hostManifest.metadata.owner,
      labels: hostManifest.metadata.labels,
      discoverySessionId,
    },
    spec: {
      installation,
      provenance: {
        discoverySessionId,
        adapterRef: hostManifest.spec.adapterRef,
        hostManifestRef: hostManifest.metadata.id,
        installationId: input.installationId,
        contractVersion: DISCOVERY_CONTRACT_VERSION,
        observedAt,
      },
      host: slices.find((s) => s.host)?.host,
      tools: slices.flatMap((s) => s.tools ?? []),
      mcp: slices.flatMap((s) => s.mcp ?? []),
      plugins: slices.flatMap((s) => s.plugins ?? []),
      skills: slices.flatMap((s) => s.skills ?? []),
      agents: slices.flatMap((s) => s.agents ?? []),
      models: slices.flatMap((s) => s.models ?? []),
      workflows: slices.flatMap((s) => s.workflows ?? []),
      mappings: mergeMappings(slices),
    },
  };

  const snapshot = validateDiscoverySnapshot(snapshotRaw);
  const candidate = snapshotToHostProfileCandidate(snapshot);
  const hostDiscoverySha = computeHostDiscoverySha(candidate);

  const proposalsDir = input.proposalsDir ?? `${configRoot}/.fabric/discovery/proposals`;
  const prior = loadLatestProposedCandidate(proposalsDir, candidate.spec.hostRef);
  const priorSha = prior ? computeHostDiscoverySha(prior) : null;
  const diff = prior && priorSha ? diffHostProfileCandidates(prior, candidate, priorSha, hostDiscoverySha) : null;

  const proposal = proposeHostProfileCandidate(candidate, proposalsDir);

  return { snapshot, candidate, hostDiscoverySha, diff, proposal };
}
