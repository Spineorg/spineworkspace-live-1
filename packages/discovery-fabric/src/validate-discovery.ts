import { z } from "zod";

import { hostManifestSchema } from "./schemas/host-manifest.ts";
import { discoverySnapshotSchema } from "./schemas/discovery-snapshot.ts";
import { hostProfileCandidateSchema } from "./schemas/host-profile-candidate.ts";

export class DiscoveryValidationError extends Error {
  constructor(
    message: string,
    readonly issues: z.ZodIssue[],
  ) {
    super(message);
    this.name = "DiscoveryValidationError";
  }
}

function formatIssues(issues: z.ZodIssue[]): string {
  return issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ");
}

export function validateHostManifest(raw: unknown) {
  const result = hostManifestSchema.safeParse(raw);
  if (!result.success) {
    throw new DiscoveryValidationError("HostManifest validation failed", result.error.issues);
  }
  return result.data;
}

export function validateDiscoverySnapshot(raw: unknown) {
  const result = discoverySnapshotSchema.safeParse(raw);
  if (!result.success) {
    throw new DiscoveryValidationError("DiscoverySnapshot validation failed", result.error.issues);
  }
  assertInstallationScoped(result.data);
  return result.data;
}

export function validateHostProfileCandidate(raw: unknown) {
  const result = hostProfileCandidateSchema.safeParse(raw);
  if (!result.success) {
    throw new DiscoveryValidationError("HostProfileCandidate validation failed", result.error.issues);
  }
  assertInstallationScopedCandidate(result.data);
  return result.data;
}

function assertInstallationScoped(snapshot: z.infer<typeof discoverySnapshotSchema>): void {
  if (snapshot.metadata.id.includes(":user-") || snapshot.metadata.id.includes("/user/")) {
    throw new DiscoveryValidationError("Discovery must be installation-scoped, not user-scoped", [
      {
        code: z.ZodIssueCode.custom,
        path: ["metadata", "id"],
        message: "principal-scoped discovery ids are forbidden",
      },
    ]);
  }
  if (snapshot.spec.installation.installationId.includes("user:")) {
    throw new DiscoveryValidationError("installationId must not encode principal identity", [
      {
        code: z.ZodIssueCode.custom,
        path: ["spec", "installation", "installationId"],
        message: "use installation fingerprint, not user id",
      },
    ]);
  }
}

function assertInstallationScopedCandidate(candidate: z.infer<typeof hostProfileCandidateSchema>): void {
  if (candidate.metadata.lifecycleStatus !== "PROPOSED") {
    throw new DiscoveryValidationError("D0 candidates must remain PROPOSED", [
      {
        code: z.ZodIssueCode.custom,
        path: ["metadata", "lifecycleStatus"],
        message: "activation is out of scope for D0",
      },
    ]);
  }
  assertInstallationScoped({
    ...candidate,
    kind: "DiscoverySnapshot",
    metadata: {
      ...candidate.metadata,
      id: candidate.spec.hostRef,
    },
    spec: {
      installation: candidate.spec.installation,
      provenance: candidate.spec.provenance,
      mappings: candidate.spec.mappings,
      tools: [],
      mcp: [],
      plugins: [],
      skills: [],
      agents: [],
      models: [],
      workflows: [],
    },
  } as z.infer<typeof discoverySnapshotSchema>);
}

export function formatDiscoveryValidationError(error: DiscoveryValidationError): string {
  return `${error.message}: ${formatIssues(error.issues)}`;
}
