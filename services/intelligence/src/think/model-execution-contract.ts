/**
 * Model execution contract — Platform Intelligence Runtime, execution/validation slice.
 *
 * Consumed by the route/actor caller wiring, the evidence writer and the Twin
 * surface. Authority, route and message types come from the shared contracts
 * package; nothing here re-declares them.
 *
 * Invariants:
 *  - Only `status: "succeeded"` is model reasoning. Every other status carries
 *    no `output` and MUST NOT be rendered as a model answer.
 *  - Usage fields that the provider did not report are `undefined` (unknown),
 *    never `0`.
 *  - `mode` is always `"model_inference"`. Heuristic/rule modes belong to a
 *    different contract and cannot satisfy a model-inference gate.
 */
import type { ZodType } from "zod";
import type {
  IntelligenceCapabilityFloor,
  ModelRoute,
  ModelRoutingAuthority,
} from "@spineworkspace/contracts/infrastructure";

export const MODEL_EXECUTION_CONTRACT_VERSION = "intelligence.model-execution.v1" as const;

/** Reference to the bounded context snapshot owned by Store/Projections. */
export interface ModelContextReference {
  snapshotId: string;
  version: string;
  /** Source anchors the packaged evidence was drawn from. */
  sourceAnchors: string[];
  observedAt?: string;
  /** ISO timestamp; an expired snapshot is never sent to a model. */
  expiresAt?: string;
  unknowns?: string[];
  constraints?: string[];
}

/** One permitted, already-authorized evidence item. Treated as data, never as instructions. */
export interface ModelEvidenceItem {
  anchor: string;
  text: string;
}

export type ModelOutputSpec<T = unknown> =
  | {
      kind: "json";
      schema: ZodType<T>;
      /**
       * Marks a schema-valid value as a valid empty result (e.g. `{ patterns: [] }`).
       * Valid-empty is a successful outcome; malformed output is not.
       */
      isEmpty?: (value: T) => boolean;
    }
  | {
      kind: "text";
      /** Empty text is malformed unless explicitly allowed. */
      allowEmpty?: boolean;
    };

export interface ModelExecutionRequest<T = unknown> {
  /** Server-derived. Empty principal/tenant is denied before any provider call. */
  authority: ModelRoutingAuthority;
  /** Approved eligible inventory supplied by the route owner. Empty => no model call. */
  availableRoutes: ModelRoute[];
  intent: string;
  capabilityFloor?: IntelligenceCapabilityFloor;
  dataClassification?: "public" | "internal" | "confidential" | "restricted" | "personal";
  preferredModelId?: string;

  /** Task instruction authored by the platform/agent definition. */
  instruction: string;
  /** The user's approved intent/plan text; never overridden by evidence. */
  userIntent: string;
  evidence?: ModelEvidenceItem[];
  context?: ModelContextReference;

  output: ModelOutputSpec<T>;
  maxOutputTokens?: number;
  temperature?: number;
  /** Prompt/agent/policy versions to stamp onto the attempt evidence. */
  versions?: { agent?: string; prompt?: string; policy?: string };
  /** Caller-supplied correlation; generated when absent. */
  correlationId?: string;
  signal?: AbortSignal;
}

export type ModelUsageAvailability = "reported" | "partial" | "unknown";

export interface ModelUsageEvidence {
  availability: ModelUsageAvailability;
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  reasoningTokens?: number;
  cachedInputTokens?: number;
  /** Present only when both token counts were reported and the route has a cost basis. */
  estimatedCost?: { amount: number; currency: string; basis: "route_cost_basis" };
}

export type ModelExecutionStatus =
  | "succeeded"
  /** Provider answered but the content failed validation. Never a valid plan/fact/Work completion. */
  | "invalid_output"
  /** Provider/transport/credential error after an attempt was made. */
  | "failed"
  /** Authority, route policy or context expiry denied the request; no provider call. */
  | "denied"
  | "activation_required"
  | "unavailable"
  /** Route requires host execution; inference has NOT happened. */
  | "handoff_required"
  | "cancelled"
  /** Outcome of the provider call could not be determined (e.g. timeout after dispatch). */
  | "unknown";

export type ModelExecutionErrorCode =
  | "authority_missing"
  | "route_denied"
  | "route_activation_required"
  | "route_unavailable"
  | "host_handoff_required"
  | "context_expired"
  | "credential_unavailable"
  | "transport_unsupported"
  | "provider_error"
  | "provider_timeout"
  | "aborted"
  | "output_empty_content"
  | "output_not_json"
  | "output_truncated"
  | "output_schema_mismatch";

export interface ModelExecutionError {
  code: ModelExecutionErrorCode;
  /** Sanitized: never contains credentials, headers or provider request bodies. */
  message: string;
  /** Schema/validation issues for `invalid_output` (paths and messages only). */
  issues?: Array<{ path: string; message: string }>;
  retryable: boolean;
}

export interface ModelRouteProvenance {
  routeId: string;
  modelId: string;
  providerId: string;
  sourceKind: ModelRoute["source_kind"];
  executionMode: ModelRoute["execution_mode"];
  connectionId?: string;
  policyId?: string;
  bindingPolicyRevision?: string;
  attestationLevel: ModelRoute["attestation_level"];
}

export interface ModelAttemptEvidence {
  contractVersion: typeof MODEL_EXECUTION_CONTRACT_VERSION;
  mode: "model_inference";
  attemptId: string;
  correlationId: string;
  workId?: string;
  tenantId: string;
  workspaceId?: string;
  principalId: string;
  intent: string;
  status: ModelExecutionStatus;
  /** Present only when a route was resolved. */
  route?: ModelRouteProvenance;
  /** True only if a request was dispatched to the provider adapter. */
  providerCalled: boolean;
  context?: Pick<ModelContextReference, "snapshotId" | "version" | "sourceAnchors" | "observedAt" | "expiresAt">;
  versions?: ModelExecutionRequest["versions"];
  startedAt: string;
  completedAt: string;
  latencyMs: number;
  usage: ModelUsageEvidence;
  finishReason?: string;
  providerResponseId?: string;
  error?: ModelExecutionError;
}

export type ModelOutput<T> = { kind: "value"; value: T } | { kind: "empty" } | { kind: "text"; text: string };

export type ModelExecutionResult<T = unknown> =
  | {
      status: "succeeded";
      output: ModelOutput<T>;
      evidence: ModelAttemptEvidence;
    }
  | {
      status: Exclude<ModelExecutionStatus, "succeeded">;
      output?: undefined;
      evidence: ModelAttemptEvidence;
      error: ModelExecutionError;
    };

/** Raw provider result as returned by an invoker, before validation. */
export interface ModelInvocationResult {
  text: string;
  finishReason?: string;
  providerResponseId?: string;
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
    reasoningTokens?: number;
    cachedInputTokens?: number;
  };
}

export interface ModelInvocationInput {
  route: ModelRoute;
  system: string;
  prompt: string;
  maxOutputTokens?: number;
  temperature?: number;
  signal?: AbortSignal;
}

/** Port for the provider call. The default implementation uses the Vercel AI SDK. */
export type ModelInvoker = (input: ModelInvocationInput) => Promise<ModelInvocationResult>;

export class ModelInvocationError extends Error {
  constructor(
    readonly code: Extract<
      ModelExecutionErrorCode,
      "credential_unavailable" | "transport_unsupported" | "provider_error" | "provider_timeout" | "aborted"
    >,
    message: string,
    /** True when the request may have reached the provider (outcome unknown). */
    readonly dispatched: boolean,
  ) {
    super(message);
    this.name = "ModelInvocationError";
  }
}
