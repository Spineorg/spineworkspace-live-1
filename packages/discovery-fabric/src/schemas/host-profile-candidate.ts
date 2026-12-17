import { z } from "zod";

import { DISCOVERY_API_VERSION, DISCOVERY_LIFECYCLE } from "../constants.ts";
import { discoveryMetadataSchema } from "./metadata.ts";
import { hostInstallationSchema } from "./host-installation.ts";
import { semanticCapabilityMappingSchema } from "./semantic-mapping.ts";
import { discoveryProvenanceSchema } from "./discovery-provenance.ts";

/**
 * Validated, installation-scoped discovery candidate (authority: PROPOSED only in D0).
 */
export const hostProfileCandidateSchema = z
  .object({
    apiVersion: z.literal(DISCOVERY_API_VERSION),
    kind: z.literal("HostProfileCandidate"),
    metadata: discoveryMetadataSchema.extend({
      installationFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
      discoverySessionId: z.string().min(1),
      lifecycleStatus: z.literal(DISCOVERY_LIFECYCLE.PROPOSED),
    }),
    spec: z
      .object({
        hostRef: z.string().min(1),
        installation: hostInstallationSchema,
        provenance: discoveryProvenanceSchema,
        discoveredCapabilities: z.array(z.string().min(1)),
        mappings: z.array(semanticCapabilityMappingSchema),
        unclassifiedToolIds: z.array(z.string().min(1)),
      })
      .strict(),
  })
  .strict()
  .superRefine((candidate, ctx) => {
    const unclassified = new Set(candidate.spec.unclassifiedToolIds);
    for (const mapping of candidate.spec.mappings) {
      if (mapping.classification === "unclassified" && !unclassified.has(mapping.implementationId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `unclassified mapping ${mapping.implementationId} must appear in unclassifiedToolIds`,
        });
      }
      if (mapping.classification === "mapped" && unclassified.has(mapping.implementationId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `mapped tool ${mapping.implementationId} cannot be listed as unclassified`,
        });
      }
    }
    for (const cap of candidate.spec.discoveredCapabilities) {
      const hasMapping = candidate.spec.mappings.some(
        (m) => m.semanticCapabilityId === cap && m.classification === "mapped",
      );
      if (!hasMapping) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `discovered capability ${cap} lacks a mapped semantic mapping`,
        });
      }
    }
  });

export type HostProfileCandidate = z.infer<typeof hostProfileCandidateSchema>;
