export const featureFlagsSchema = {};

export type FeatureFlags = Record<string, unknown>;

export function getFeatureFlags(): FeatureFlags {
  return {};
}

export function isFeatureEnabled(_flag: string): boolean {
  return false;
}
