import { createHash } from "node:crypto";

import { canonicalJsonString } from "@spineworkspace/config-fabric/canonical-json";

import type { HostProfileCandidate } from "./schemas/host-profile-candidate.ts";

/** Canonical hash identity for a validated discovery candidate (installation-scoped). */
export function computeHostDiscoverySha(candidate: HostProfileCandidate): string {
  const hashInput = {
    apiVersion: candidate.apiVersion,
    kind: candidate.kind,
    metadata: candidate.metadata,
    spec: candidate.spec,
  };
  return createHash("sha256").update(canonicalJsonString(hashInput)).digest("hex");
}
