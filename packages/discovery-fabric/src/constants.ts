export const DISCOVERY_API_VERSION = "spineworkspace.io/v1";

/** D0 compiler / contract slice (not the bootstrap fabric compiler). */
export const DISCOVERY_CONTRACT_VERSION = "discovery-0.1.0";

export const DISCOVERY_MANIFEST_KIND = "HostManifest" as const;

export const DISCOVERY_LIFECYCLE = {
  /** D0 ceiling — no activation beyond this state. */
  PROPOSED: "PROPOSED",
} as const;

export type DiscoveryLifecycleStatus =
  (typeof DISCOVERY_LIFECYCLE)[keyof typeof DISCOVERY_LIFECYCLE];

export const TOOL_CLASSIFICATION = {
  MAPPED: "mapped",
  UNCLASSIFIED: "unclassified",
} as const;

export type ToolClassification = (typeof TOOL_CLASSIFICATION)[keyof typeof TOOL_CLASSIFICATION];

export const FINGERPRINT_ALGORITHM = "sha256" as const;
