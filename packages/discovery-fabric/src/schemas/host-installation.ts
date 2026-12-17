import { z } from "zod";

import { FINGERPRINT_ALGORITHM } from "../constants.ts";

export const installationFingerprintSchema = z
  .object({
    algorithm: z.literal(FINGERPRINT_ALGORITHM),
    value: z.string().regex(/^[a-f0-9]{64}$/, "fingerprint value must be sha256 hex"),
  })
  .strict();

/**
 * Installation anchor for Discovery Fabric — scoped to a host installation, not a Descope principal.
 */
export const hostInstallationSchema = z
  .object({
    installationId: z
      .string()
      .min(1)
      .describe("Stable id for this host installation instance (not a user id)"),
    hostManifestRef: z.string().min(1),
    fingerprint: installationFingerprintSchema,
    discoveredAt: z.string().datetime().optional(),
  })
  .strict();

export type HostInstallation = z.infer<typeof hostInstallationSchema>;

export type InstallationFingerprintInput = {
  hostManifestRef: string;
  installationId: string;
  signals: Record<string, string>;
};
