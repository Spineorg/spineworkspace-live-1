import { DISCOVERY_CONTRACT_VERSION, FINGERPRINT_ALGORITHM, TOOL_CLASSIFICATION } from "../constants.ts";

export const fixtureHostManifest = {
  apiVersion: "spineworkspace.io/v1",
  kind: "HostManifest",
  metadata: { id: "host.cursor", version: "0.1.0", owner: "platform" },
  spec: {
    hostRef: "host.cursor",
    adapterRef: "discovery-adapters/generic-v1",
    discoveryContractVersion: DISCOVERY_CONTRACT_VERSION,
    supportedSurfaces: ["host", "tools", "mcp", "plugins", "skills", "agents", "models", "workflows"],
  },
};

const fingerprint = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

export const fixtureSnapshotV1 = {
  apiVersion: "spineworkspace.io/v1",
  kind: "DiscoverySnapshot",
  metadata: {
    id: "host.cursor",
    version: "0.1.0",
    discoverySessionId: "ds_fixture_001",
  },
  spec: {
    installation: {
      installationId: "inst_fixture_01",
      hostManifestRef: "host.cursor",
      fingerprint: { algorithm: FINGERPRINT_ALGORITHM, value: fingerprint },
    },
    provenance: {
      discoverySessionId: "ds_fixture_001",
      adapterRef: "discovery-adapters/generic-v1",
      hostManifestRef: "host.cursor",
      installationId: "inst_fixture_01",
      contractVersion: DISCOVERY_CONTRACT_VERSION,
      observedAt: "2026-10-06T08:00:00.000Z",
    },
    tools: [
      { id: "github.create_pull_request", kind: "tool", name: "github.create_pull_request" },
      { id: "unknown-local-cli", kind: "tool", name: "unknown-local-cli" },
    ],
    mappings: [
      {
        implementationId: "github.create_pull_request",
        implementationKind: "tool",
        implementationName: "github.create_pull_request",
        semanticCapabilityId: "repository.pr.create",
        classification: TOOL_CLASSIFICATION.MAPPED,
        routable: false,
      },
      {
        implementationId: "unknown-local-cli",
        implementationKind: "tool",
        implementationName: "unknown-local-cli",
        classification: TOOL_CLASSIFICATION.UNCLASSIFIED,
        routable: false,
      },
    ],
  },
};

export const fixtureCandidateV1 = {
  apiVersion: "spineworkspace.io/v1",
  kind: "HostProfileCandidate",
  metadata: {
    id: "host.cursor",
    installationFingerprint: fingerprint,
    discoverySessionId: "ds_fixture_001",
    lifecycleStatus: "PROPOSED",
  },
  spec: {
    hostRef: "host.cursor",
    installation: fixtureSnapshotV1.spec.installation,
    provenance: fixtureSnapshotV1.spec.provenance,
    discoveredCapabilities: ["repository.pr.create"],
    mappings: fixtureSnapshotV1.spec.mappings,
    unclassifiedToolIds: ["unknown-local-cli"],
  },
};
