import type { HostProfileCandidate } from "./schemas/host-profile-candidate.ts";

export type CandidateDiffEntry = {
  id: string;
  change: "added" | "removed" | "changed" | "widened";
  detail?: string;
};

export type HostProfileCandidateDiff = {
  fromHostDiscoverySha: string;
  toHostDiscoverySha: string;
  entries: CandidateDiffEntry[];
  hasExpansion: boolean;
  hasReduction: boolean;
};

function capabilitySet(candidate: HostProfileCandidate): Set<string> {
  return new Set(candidate.spec.discoveredCapabilities);
}

function mappingKey(candidate: HostProfileCandidate, implementationId: string): string | undefined {
  return candidate.spec.mappings.find((m) => m.implementationId === implementationId)?.semanticCapabilityId;
}

/**
 * Diff two validated candidates. Expansion is flagged for governance/consent in later phases — never auto-activates.
 */
export function diffHostProfileCandidates(
  previous: HostProfileCandidate,
  next: HostProfileCandidate,
  previousSha: string,
  nextSha: string,
): HostProfileCandidateDiff {
  const entries: CandidateDiffEntry[] = [];

  const prevCaps = capabilitySet(previous);
  const nextCaps = capabilitySet(next);

  for (const cap of nextCaps) {
    if (!prevCaps.has(cap)) {
      entries.push({ id: cap, change: "widened", detail: "new semantic capability in discovery" });
    }
  }
  for (const cap of prevCaps) {
    if (!nextCaps.has(cap)) {
      entries.push({ id: cap, change: "removed", detail: "capability absent after rediscovery" });
    }
  }

  const prevImpl = new Set(previous.spec.mappings.map((m) => m.implementationId));
  const nextImpl = new Set(next.spec.mappings.map((m) => m.implementationId));

  for (const id of nextImpl) {
    if (!prevImpl.has(id)) {
      entries.push({ id, change: "added", detail: "new implementation surface" });
    } else {
      const prevSem = mappingKey(previous, id);
      const nextSem = mappingKey(next, id);
      if (prevSem !== nextSem) {
        entries.push({
          id,
          change: prevSem && nextSem ? "changed" : "widened",
          detail: `semantic mapping ${prevSem ?? "none"} → ${nextSem ?? "none"}`,
        });
      }
    }
  }
  for (const id of prevImpl) {
    if (!nextImpl.has(id)) {
      entries.push({ id, change: "removed", detail: "implementation surface removed" });
    }
  }

  const hasExpansion = entries.some((e) => e.change === "added" || e.change === "widened");
  const hasReduction = entries.some((e) => e.change === "removed");

  return {
    fromHostDiscoverySha: previousSha,
    toHostDiscoverySha: nextSha,
    entries,
    hasExpansion,
    hasReduction,
  };
}
