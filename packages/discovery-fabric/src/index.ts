export {
  DISCOVERY_API_VERSION,
  DISCOVERY_CONTRACT_VERSION,
  DISCOVERY_LIFECYCLE,
  DISCOVERY_MANIFEST_KIND,
  TOOL_CLASSIFICATION,
  FINGERPRINT_ALGORITHM,
} from "./constants.ts";

export type { HostManifest } from "./schemas/host-manifest.ts";
export { hostManifestSchema, hostManifestSpecSchema } from "./schemas/host-manifest.ts";

export type { HostInstallation, InstallationFingerprintInput } from "./schemas/host-installation.ts";
export {
  hostInstallationSchema,
  installationFingerprintSchema,
} from "./schemas/host-installation.ts";

export type { DiscoverySnapshot } from "./schemas/discovery-snapshot.ts";
export { discoverySnapshotSchema } from "./schemas/discovery-snapshot.ts";

export type { HostProfileCandidate } from "./schemas/host-profile-candidate.ts";
export { hostProfileCandidateSchema } from "./schemas/host-profile-candidate.ts";

export type { SemanticCapabilityMapping } from "./schemas/semantic-mapping.ts";
export { semanticCapabilityMappingSchema } from "./schemas/semantic-mapping.ts";

export type { DiscoveryProvenance } from "./schemas/discovery-provenance.ts";
export { discoveryProvenanceSchema } from "./schemas/discovery-provenance.ts";

export { computeInstallationFingerprint } from "./installation-fingerprint.ts";
export { computeHostDiscoverySha } from "./host-discovery-sha.ts";
export {
  diffHostProfileCandidates,
  type HostProfileCandidateDiff,
  type CandidateDiffEntry,
} from "./candidate-diff.ts";

export {
  type HostDiscoveryAdapter,
  type HostDiscoveryAdapterContext,
  type HostDiscoveryAdapterRegistry,
  type HostDiscoverySurfaceSlice,
} from "./host-discovery-adapter.ts";

export {
  DiscoveryValidationError,
  validateHostManifest,
  validateDiscoverySnapshot,
  validateHostProfileCandidate,
  formatDiscoveryValidationError,
} from "./validate-discovery.ts";

export { snapshotToHostProfileCandidate } from "./snapshot-to-candidate.ts";

export { loadHostManifestById, findHostManifestRoot } from "./load-host-manifest.ts";
export { loadSemanticMap, normalizeImplementation, type SemanticMapDocument } from "./semantic-normalize.ts";
export {
  createDefaultAdapterRegistry,
  resolveDiscoveryAdapter,
} from "./adapter-registry.ts";
export { genericV1DiscoveryAdapter } from "./adapters/generic-v1-adapter.ts";
export { runDiscoveryAgent, type RunDiscoveryAgentInput, type RunDiscoveryAgentResult } from "./discovery-agent.ts";
export {
  proposeHostProfileCandidate,
  loadLatestProposedCandidate,
  type ProposedCandidateRecord,
  type ProposeCandidateResult,
} from "./propose-candidate.ts";
