export {
  API_VERSION,
  COMPILER_VERSION,
  CONFIGURATION_VIEW_LANE_VERSION,
  DEPLOYMENT_BY_SPINE_ENV,
  FUNDAMENTAL_KINDS,
} from "./constants.ts";
export {
  CONFIGURATION_VIEW_LEVELS,
  FORBIDDEN_VIEW_AUTHORITY_KEYS,
  findConfigurationViewRoot,
  loadConfigurationViewFiles,
  validateConfigurationViews,
  type ConfigurationViewLevel,
  type ConfigurationViewManifest,
  type LoadedConfigurationView,
} from "./load-configuration-views.ts";
export {
  ConfigurationViewResolutionError,
  resolveConfigurationView,
  type ConfigurationViewScope,
  type ResolvedConfigurationView,
} from "./resolve-configuration-view.ts";
export {
  compileViewLane,
  computeTenantViewSha,
  resolveSessionConfiguration,
  type CompiledViewLane,
} from "./compiled-view-lane.ts";
export {
  USER_PERMITTED_PATHS,
  VIEW_LOCKS_KEY,
  findSecretViolations,
  pathsCollide,
  writtenPaths,
  type ViewLevel,
} from "./view-policy.ts";
export {
  assessConfigurationState,
  type ActiveConfiguration,
  type ConfigurationStateAssessment,
  type DesiredConfiguration,
  type ObservedReadiness,
} from "./configuration-state.ts";
export { canonicalJsonString, canonicalize } from "./canonical-json.ts";
export {
  FabricValidationError,
  formatFabricIssues,
  type FabricValidationIssue,
} from "./errors.ts";
export { loadManifestFiles, findFabricManifestRoot } from "./load-manifests.ts";
export { loadDiscoveryManifestFiles, findDiscoveryManifestRoot } from "./load-discovery-manifests.ts";
export {
  verifyBootstrapCapabilityParity,
  type CapabilityParityReport,
  type CapabilityParityRow,
} from "./capability-parity.ts";
export { validateManifests } from "./validate-manifests.ts";
export { loadGatewayWebRuntimeAuthority } from "./runtime-authority.ts";
export {
  verifyGatewayWebEquivalence,
  type EquivalenceComparison,
  type EquivalenceReport,
} from "./equivalence.ts";
export {
  parseEffectiveConfigJson,
  verifyPinnedSha,
  type ParsedEffectiveConfigBundle,
  type PersistedEffectiveConfig,
  type LensIndexEntry,
} from "./load-effective-config.ts";
export { loadLensManifestFiles, lensIndexFromManifests } from "./load-lens-manifests.ts";
export {
  compiledDescopeProjectId,
  compiledGatewayPublicUrl,
  compiledIdentityAdapterId,
  compiledIdentityProjectId,
} from "./compiled-slice.ts";
export {
  compileEffectiveConfig,
  type EffectiveConfigBundle,
  type CompileEffectiveConfigInput,
} from "./compile-effective-config.ts";
export {
  buildFabricLaneArtifact,
  type FabricLaneArtifact,
  type FabricLensSummary,
  type FabricManifestSummary,
  type PlatformFabricArtifact,
} from "./platform-fabric-artifact.ts";
export {
  compileGatewayServiceBindings,
  formatWranglerServiceBindingsToml,
  parseWranglerTestServiceBinding,
  resolveWorkerDeployment,
  type WranglerServiceBinding,
} from "./wrangler-bindings.ts";
