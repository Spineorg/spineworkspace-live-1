// ═══════════════════════════════════════════════════════════════════════════════
// Projection Engine — Public API
//
// This is the sole entry point for the Projection Engine package.
// All exports are stable contracts consumed by the gateway (BFF).
// ═══════════════════════════════════════════════════════════════════════════════

export { EntityAssembler } from "./assemblers/entity-assembler";
export { RelationshipResolver } from "./resolvers/relationship-resolver";
export {
  resolveObjectiveChain,
  computePriorityRank,
  rankContext,
  classifyRankingOrigin,
  isTrustedRankingOrigin,
  RANKING_BUDGET,
  OBJECTIVE_CHAIN_EDGES,
} from "./resolvers/objective-chain-resolver";
export type {
  ObjectiveChainInput,
  ObjectiveChainEdge,
  ChainRelatedEntity,
  ObjectivePriority,
  ResolvedObjectiveChain,
  KpiHealthInput,
  PriorityRankingInput,
  RankingSignalInput,
  RankingSignalOrigin,
  RankingSignalSeverity,
} from "./resolvers/objective-chain-resolver";
export { CapabilityResolver } from "./resolvers/capability-resolver";
export { ReadinessCalculator } from "./resolvers/readiness-calculator";
export { ProjectionProfileResolver } from "./resolvers/projection-profile-resolver";
export { KnowledgeEnricher, SignalEnricher } from "./enrichers/knowledge-enricher";
export { GovernanceEvaluator } from "./evaluators/governance-evaluator";
export {
  ACCOUNT_360_COVERAGE_CONTRACT,
  capabilityIdToContextDomains,
  contractForProjection,
  evaluateProjectionCoverage,
  evaluateWorkbenchProjectionCoverage,
  projectionClaimIsSubstantiated,
  type ContextDomainEvidence,
  type ContextDomainId,
  type EvaluateProjectionCoverageInput,
  type ProjectionCoverageContract,
  type ProjectionCoverageEvaluation,
  type ProjectionEligibilityState,
} from "./evaluators/projection-coverage-evaluator";
export {
  CONTEXT_DOMAIN_IDS,
  composeDomainProjections,
  composeProjectionSnapshot,
  domainDisplayState,
  validateDomainProjection,
  validateProjectionSnapshotResponse,
  type ComposeDomainProjectionsInput,
  type ComposeSnapshotInput,
  type DomainCoverageState,
  type DomainDisplayState,
  type DomainFreshness,
  type DomainFreshnessState,
  type DomainProjection,
  type DomainReasonCode,
  type DomainSourceReport,
  type ProjectionSnapshotResponse,
} from "./domain-projection-composer";
export { BusinessContextEnricher } from "./enrichers/business-context-enricher";
export type {
  BusinessContext,
  CanonicalKpiRecordInput,
} from "./enrichers/business-context-enricher";
export { resolveEntityObjectiveChain } from "./resolvers/objective-chain-resolver";
export type {
  EntityObjectiveChain,
  SelectedEntityChainInput,
} from "./resolvers/objective-chain-resolver";
export {
  mapToWorkbenchProjection,
  type MapWorkbenchProjectionOptions,
} from "./mappers/workbench-projection-mapper";
export type {
  BusinessObjective,
  BusinessGoal,
  BusinessKPI,
  BusinessValueState,
  BusinessProvenance,
  KpiEvaluationStatus,
  KpiEvaluationDirection,
} from "./types/index";
export { evaluateMetricStatus } from "./context/kpi-evaluation";
export { findFabricatedFacts } from "./context/goal-context";
export {
  ProjectionEngine,
  ProjectionCompositionError,
  adaptiveDepartmentToLegacy,
} from "./projection-engine";
export {
  ProjectionInvalidationCoordinator,
  projectionAffectedBy,
  evaluateQueuedExecutionEligibility,
  type ProjectionDescriptor,
  type ProjectionStateRecord,
  type ProjectionStateStore,
  type ProjectionInvalidationOutcome,
  type ProjectionFreshnessReport,
  type MarkRefreshedInput,
  type QueuedExecutionCandidate,
  type ExecutionEligibilityState,
  type ExecutionEligibilityReason,
  type ExecutionEligibilityDecision,
} from "./projection-invalidation";
export {
  composeGovernedContextProjection,
  ContextProjectionDeniedError,
  type ComposeGovernedContextProjectionInput,
} from "./governed-context-projection";
export {
  deriveFounderExecutionProjection,
  type CanonicalContinuityEnvelopeView,
  type DecisionLineageEntry,
  type DeriveFounderExecutionProjectionInput,
  type DerivedDimensionScore,
  type DimensionEvidenceInput,
  type EvidenceTier,
  type FounderExecutionProjection,
  type PaxelDimensionId,
  type RegressionFinding,
  type UnresolvedCommitmentEntry,
} from "./founder-execution-projection";

export type {
  // Core contracts
  ProjectionRequest,
  LegacyProjectionRequest,
  ProjectionEngineRequest,
  ProjectionResponse,
  SharedWorkbench,
  ProjectionMetadata,
  WorkbenchProvenance,
  WorkbenchUser,

  // Spine entities
  SpineEntity,
  EntityProvenance,
  Relationship,
  TimelineEvent,

  // Intelligence
  Signal,
  SignalAction,
  MemoryRecord,
  KnowledgeContext,
  TopicSummary,
  Learning,
  Conversation,

  // Capabilities & Governance
  Capability,
  GovernanceStateProjection,
  AvailableAction,
  ActionParameter,

  // Twin
  TwinContext,
  Proposal,
  ProposalAction,

  // Readiness
  ReadinessReport,
  ReadinessBucket,
} from "./types";
