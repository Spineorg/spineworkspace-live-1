import { z } from "zod";

import { DISCOVERY_API_VERSION } from "../constants.ts";
import { discoveryMetadataSchema } from "./metadata.ts";
import { hostInstallationSchema } from "./host-installation.ts";
import { semanticCapabilityMappingSchema } from "./semantic-mapping.ts";
import { discoveryProvenanceSchema } from "./discovery-provenance.ts";

const discoveredEntitySchema = z
  .object({
    id: z.string().min(1),
    kind: z.enum(["tool", "mcp", "plugin", "skill", "agent", "model", "workflow", "host"]),
    name: z.string().min(1),
    raw: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

/**
 * Raw normalized discovery output before candidate validation / hashing.
 */
export const discoverySnapshotSchema = z
  .object({
    apiVersion: z.literal(DISCOVERY_API_VERSION),
    kind: z.literal("DiscoverySnapshot"),
    metadata: discoveryMetadataSchema.extend({
      discoverySessionId: z.string().min(1),
    }),
    spec: z
      .object({
        installation: hostInstallationSchema,
        provenance: discoveryProvenanceSchema,
        host: discoveredEntitySchema.optional(),
        tools: z.array(discoveredEntitySchema).default([]),
        mcp: z.array(discoveredEntitySchema).default([]),
        plugins: z.array(discoveredEntitySchema).default([]),
        skills: z.array(discoveredEntitySchema).default([]),
        agents: z.array(discoveredEntitySchema).default([]),
        models: z.array(discoveredEntitySchema).default([]),
        workflows: z.array(discoveredEntitySchema).default([]),
        mappings: z.array(semanticCapabilityMappingSchema).default([]),
      })
      .strict(),
  })
  .strict();

export type DiscoverySnapshot = z.infer<typeof discoverySnapshotSchema>;
