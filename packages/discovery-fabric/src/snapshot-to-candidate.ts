import { DISCOVERY_LIFECYCLE } from "./constants.ts";
import type { DiscoverySnapshot } from "./schemas/discovery-snapshot.ts";
import type { HostProfileCandidate } from "./schemas/host-profile-candidate.ts";
import { validateHostProfileCandidate } from "./validate-discovery.ts";

/**
 * Promote a validated snapshot into a PROPOSED candidate (no activation side effects).
 */
export function snapshotToHostProfileCandidate(snapshot: DiscoverySnapshot): HostProfileCandidate {
  const discoveredCapabilities = [
    ...new Set(
      snapshot.spec.mappings
        .filter((m) => m.classification === "mapped" && m.semanticCapabilityId)
        .map((m) => m.semanticCapabilityId as string),
    ),
  ].sort();

  const unclassifiedToolIds = snapshot.spec.mappings
    .filter((m) => m.classification === "unclassified")
    .map((m) => m.implementationId)
    .sort();

  const candidate: HostProfileCandidate = {
    apiVersion: snapshot.apiVersion,
    kind: "HostProfileCandidate",
    metadata: {
      id: snapshot.metadata.id,
      version: snapshot.metadata.version,
      owner: snapshot.metadata.owner,
      labels: snapshot.metadata.labels,
      installationFingerprint: snapshot.spec.installation.fingerprint.value,
      discoverySessionId: snapshot.metadata.discoverySessionId,
      lifecycleStatus: DISCOVERY_LIFECYCLE.PROPOSED,
    },
    spec: {
      hostRef: snapshot.metadata.id,
      installation: snapshot.spec.installation,
      provenance: snapshot.spec.provenance,
      discoveredCapabilities,
      mappings: snapshot.spec.mappings,
      unclassifiedToolIds,
    },
  };

  return validateHostProfileCandidate(candidate);
}
