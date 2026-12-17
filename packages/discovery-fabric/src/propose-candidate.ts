import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { canonicalJsonString } from "@spineworkspace/config-fabric/canonical-json";

import { computeHostDiscoverySha } from "./host-discovery-sha.ts";
import type { HostProfileCandidate } from "./schemas/host-profile-candidate.ts";
import { validateHostProfileCandidate } from "./validate-discovery.ts";

export type ProposedCandidateRecord = {
  status: "PROPOSED";
  hostDiscoverySha: string;
  candidate: HostProfileCandidate;
  proposedAt: string;
};

export type ProposeCandidateResult = {
  hostDiscoverySha: string;
  candidatePath: string;
  latestPointerPath: string;
  record: ProposedCandidateRecord;
};

export function loadLatestProposedCandidate(
  proposalsDir: string,
  hostRef: string,
): HostProfileCandidate | null {
  const pointerPath = join(proposalsDir, hostRef, "latest.json");
  try {
    const pointer = JSON.parse(readFileSync(pointerPath, "utf8")) as { candidatePath?: string };
    if (!pointer.candidatePath) return null;
    const raw = JSON.parse(readFileSync(pointer.candidatePath, "utf8")) as ProposedCandidateRecord;
    return validateHostProfileCandidate(raw.candidate);
  } catch {
    return null;
  }
}

/** Persist a validated candidate for review — not activation. */
export function proposeHostProfileCandidate(
  candidate: HostProfileCandidate,
  proposalsDir: string,
): ProposeCandidateResult {
  const validated = validateHostProfileCandidate(candidate);
  const hostDiscoverySha = computeHostDiscoverySha(validated);
  const hostDir = join(proposalsDir, validated.spec.hostRef);
  mkdirSync(hostDir, { recursive: true });

  const record: ProposedCandidateRecord = {
    status: "PROPOSED",
    hostDiscoverySha,
    candidate: validated,
    proposedAt: new Date().toISOString(),
  };

  const candidatePath = join(hostDir, `${hostDiscoverySha}.json`);
  writeFileSync(candidatePath, `${canonicalJsonString(record)}\n`, "utf8");

  const latestPointerPath = join(hostDir, "latest.json");
  writeFileSync(
    latestPointerPath,
    `${canonicalJsonString({ hostDiscoverySha, candidatePath, status: "PROPOSED" })}\n`,
    "utf8",
  );

  return { hostDiscoverySha, candidatePath, latestPointerPath, record };
}
