/**
 * @spineworkspace/webhooks — ingress kernel.
 *
 * Shared by every inbound path (provider webhooks, connector sync, host push,
 * loader batches) so idempotency, quarantine, checkpoints and provenance behave
 * the same way regardless of which door the data came through.
 *
 * The kernel stops at the canonical handoff. It does not write Spine truth.
 */

export type {
  DeliveryClaim,
  DeliveryRecord,
  DeliveryStatus,
  HmacAuthDescriptor,
  HmacSignedPayload,
  HubSpotSignatureAuthDescriptor,
  IngressAuthDescriptor,
  IngressAuthMode,
  IngressCheckpoint,
  IngressCheckpointStatus,
  IngressClosureState,
  IngressDisposition,
  IngressEnvelope,
  IngressEventClass,
  IngressFlow,
  IngressOutcome,
  IngressProvenance,
  IngressQuarantineEntry,
  IngressReasonCode,
  IngressReplayProvenance,
  IngressRequest,
  IngressSourceDescriptor,
  IngressSourceKind,
  NoAuthDescriptor,
  PipelineHandoff,
  SharedSecretAuthDescriptor,
  SlackSignatureAuthDescriptor,
  SourceAuthorizationDecision,
  StripeSignatureAuthDescriptor,
  TenantAttribution,
} from "./contracts";

export {
  deriveDeliveryKey,
  digestPayload,
  sha256Hex,
  UNATTRIBUTED_DELIVERY_SCOPE,
} from "./delivery-key";
export { stableId, stableIdFromDigest } from "./stable-id";
export {
  authorizeSource,
  credentialMatches,
  timingSafeEqual,
  type AuthorizeSourceInput,
} from "./source-authorization";

export {
  createD1DeliveryLedger,
  createMemoryDeliveryLedger,
  type D1Like,
  type DeliveryFilter,
  type DeliveryLedger,
} from "./idempotency-ledger";

export {
  createD1Quarantine,
  createMemoryQuarantine,
  type QuarantineFilter,
  type QuarantineSink,
} from "./quarantine";

export {
  createD1CheckpointStore,
  createMemoryCheckpointStore,
  type CheckpointStore,
} from "./checkpoint";

export {
  authorizeRequest,
  buildHandoff,
  DEFAULT_MAX_ATTEMPTS,
  digestHandoff,
  ingest,
  summarizeOutcomes,
  type BindingDecision,
  type BindingQuery,
  type IngressDeps,
} from "./ingress";

export {
  executeReplay,
  planReplay,
  type ReplayAudit,
  type ReplayPlan,
  type ReplayResult,
} from "./replay";
