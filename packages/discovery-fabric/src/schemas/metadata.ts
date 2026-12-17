import { z } from "zod";

const semverPattern = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;

/** Installation-scoped discovery metadata — never principal-scoped ids. */
export const discoveryMetadataSchema = z
  .object({
    id: z
      .string()
      .min(1)
      .regex(
        /^host\.[a-z0-9][a-z0-9.-]*$/,
        "discovery metadata.id must be host-scoped (host.<name>), not user-scoped",
      ),
    version: z.string().regex(semverPattern, "metadata.version must be valid semver").optional(),
    owner: z.enum(["platform", "tenant", "marketplace"]).optional(),
    labels: z.record(z.string(), z.string()).optional(),
  })
  .strict();
