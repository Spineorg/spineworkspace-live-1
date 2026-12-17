import { z } from "zod";

import { DISCOVERY_CONTRACT_VERSION } from "../constants.ts";

export const discoveryProvenanceSchema = z
  .object({
    discoverySessionId: z.string().min(1),
    adapterRef: z.string().min(1),
    hostManifestRef: z.string().min(1),
    installationId: z.string().min(1),
    contractVersion: z.literal(DISCOVERY_CONTRACT_VERSION),
    observedAt: z.string().datetime(),
    sourceRevision: z.string().optional(),
    notes: z.array(z.string()).optional(),
  })
  .strict();

export type DiscoveryProvenance = z.infer<typeof discoveryProvenanceSchema>;
