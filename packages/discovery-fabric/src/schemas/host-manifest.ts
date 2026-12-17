import { z } from "zod";

import { DISCOVERY_API_VERSION, DISCOVERY_MANIFEST_KIND } from "../constants.ts";
import { discoveryMetadataSchema } from "./metadata.ts";

/** Registry-driven host adapter declaration (no host-specific engine branches). */
export const hostManifestSpecSchema = z
  .object({
    hostRef: z
      .string()
      .min(1)
      .regex(/^host\.[a-z0-9][a-z0-9.-]*$/, "hostRef must be installation host id (host.<name>)"),
    adapterRef: z
      .string()
      .min(1)
      .describe("Logical adapter binding resolved via manifest registry, not hard-coded host checks"),
    discoveryContractVersion: z.string().min(1),
    supportedSurfaces: z
      .array(z.enum(["host", "tools", "mcp", "plugins", "skills", "agents", "models", "workflows"]))
      .min(1),
    /** Manifest-driven inspection profile — adapters read this, not host vendor branches. */
    inspection: z
      .object({
        installationRootSignal: z.string().min(1).default("installationRoot"),
        fileProbes: z
          .array(
            z
              .object({
                id: z.string().min(1),
                relativePath: z.string().min(1),
                surface: z.enum(["host", "tools", "mcp", "plugins", "skills", "agents", "models", "workflows"]),
              })
              .strict(),
          )
          .default([]),
      })
      .strict()
      .optional(),
  })
  .strict();

export const hostManifestSchema = z
  .object({
    apiVersion: z.literal(DISCOVERY_API_VERSION),
    kind: z.literal(DISCOVERY_MANIFEST_KIND),
    metadata: discoveryMetadataSchema,
    spec: hostManifestSpecSchema,
  })
  .strict();

export type HostManifest = z.infer<typeof hostManifestSchema>;
