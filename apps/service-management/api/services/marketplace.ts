import type { RuntimeProfile } from "../../contracts/auth";

const runtimeProfiles: readonly RuntimeProfile[] = ["development", "customer_zero", "external"];

export function isRuntimeProfile(value: string): value is RuntimeProfile {
  return runtimeProfiles.includes(value as RuntimeProfile);
}
