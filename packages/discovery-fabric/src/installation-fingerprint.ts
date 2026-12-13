import { createHash } from "node:crypto";

import { canonicalJsonString } from "@spineworkspace/config-fabric/canonical-json";

import { FINGERPRINT_ALGORITHM } from "./constants.ts";
import type { InstallationFingerprintInput } from "./schemas/host-installation.ts";

export function computeInstallationFingerprint(input: InstallationFingerprintInput): {
  algorithm: typeof FINGERPRINT_ALGORITHM;
  value: string;
} {
  const payload = {
    algorithm: FINGERPRINT_ALGORITHM,
    hostManifestRef: input.hostManifestRef,
    installationId: input.installationId,
    signals: input.signals,
  };
  const value = createHash("sha256").update(canonicalJsonString(payload)).digest("hex");
  return { algorithm: FINGERPRINT_ALGORITHM, value };
}
