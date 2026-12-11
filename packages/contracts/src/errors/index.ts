/**
 * Error Contract — Standardized Error Codes
 *
 * Version: 1.0.0
 */

export interface ErrorContract {
  /** Error code */
  code: string;

  /** Human-readable message */
  message: string;

  /** Error category */
  category: ErrorCategory;

  /** Whether operation can be retried */
  retryable: boolean;

  /** Suggested retry delay in ms */
  retryAfterMs?: number;

  /** Additional context */
  details?: Record<string, unknown>;
}

export type ErrorCategory =
  | "authentication"
  | "authorization"
  | "validation"
  | "governance"
  | "not_found"
  | "conflict"
  | "rate_limit"
  | "capability_unavailable"
  | "provider_error"
  | "internal"
  | "timeout"
  | "contract_mismatch";

export const ErrorCodes = {
  // Authentication
  AUTH_REQUIRED: {
    code: "AUTH_REQUIRED",
    category: "authentication" as ErrorCategory,
    retryable: false,
  },
  AUTH_EXPIRED: {
    code: "AUTH_EXPIRED",
    category: "authentication" as ErrorCategory,
    retryable: false,
  },
  AUTH_INVALID: {
    code: "AUTH_INVALID",
    category: "authentication" as ErrorCategory,
    retryable: false,
  },

  // Authorization
  ACCESS_DENIED: {
    code: "ACCESS_DENIED",
    category: "authorization" as ErrorCategory,
    retryable: false,
  },
  GOVERNANCE_BLOCKED: {
    code: "GOVERNANCE_BLOCKED",
    category: "governance" as ErrorCategory,
    retryable: false,
  },
  APPROVAL_REQUIRED: {
    code: "APPROVAL_REQUIRED",
    category: "governance" as ErrorCategory,
    retryable: false,
  },
  INSUFFICIENT_AUTHORITY: {
    code: "INSUFFICIENT_AUTHORITY",
    category: "authorization" as ErrorCategory,
    retryable: false,
  },

  // Validation
  INVALID_PAYLOAD: {
    code: "INVALID_PAYLOAD",
    category: "validation" as ErrorCategory,
    retryable: false,
  },
  MISSING_REQUIRED_FIELD: {
    code: "MISSING_REQUIRED_FIELD",
    category: "validation" as ErrorCategory,
    retryable: false,
  },
  VERSION_MISMATCH: {
    code: "VERSION_MISMATCH",
    category: "validation" as ErrorCategory,
    retryable: false,
  },
  IDEMPOTENCY_CONFLICT: {
    code: "IDEMPOTENCY_CONFLICT",
    category: "conflict" as ErrorCategory,
    retryable: false,
  },

  // Not Found
  ENTITY_NOT_FOUND: {
    code: "ENTITY_NOT_FOUND",
    category: "not_found" as ErrorCategory,
    retryable: false,
  },
  PROJECTION_NOT_FOUND: {
    code: "PROJECTION_NOT_FOUND",
    category: "not_found" as ErrorCategory,
    retryable: false,
  },
  CAPABILITY_NOT_FOUND: {
    code: "CAPABILITY_NOT_FOUND",
    category: "not_found" as ErrorCategory,
    retryable: false,
  },

  // Conflict
  CONCURRENT_MODIFICATION: {
    code: "CONCURRENT_MODIFICATION",
    category: "conflict" as ErrorCategory,
    retryable: true,
  },
  RESOURCE_LOCKED: {
    code: "RESOURCE_LOCKED",
    category: "conflict" as ErrorCategory,
    retryable: true,
  },

  // Rate Limit
  RATE_LIMITED: { code: "RATE_LIMITED", category: "rate_limit" as ErrorCategory, retryable: true },
  QUOTA_EXCEEDED: {
    code: "QUOTA_EXCEEDED",
    category: "rate_limit" as ErrorCategory,
    retryable: true,
  },

  // Capability
  CAPABILITY_UNAVAILABLE: {
    code: "CAPABILITY_UNAVAILABLE",
    category: "capability_unavailable" as ErrorCategory,
    retryable: true,
  },
  CAPABILITY_DEGRADED: {
    code: "CAPABILITY_DEGRADED",
    category: "capability_unavailable" as ErrorCategory,
    retryable: true,
  },
  PROVIDER_UNREACHABLE: {
    code: "PROVIDER_UNREACHABLE",
    category: "provider_error" as ErrorCategory,
    retryable: true,
  },
  PROVIDER_ERROR: {
    code: "PROVIDER_ERROR",
    category: "provider_error" as ErrorCategory,
    retryable: true,
  },

  // Internal
  INTERNAL_ERROR: {
    code: "INTERNAL_ERROR",
    category: "internal" as ErrorCategory,
    retryable: true,
  },
  SERVICE_UNAVAILABLE: {
    code: "SERVICE_UNAVAILABLE",
    category: "internal" as ErrorCategory,
    retryable: true,
  },
  TIMEOUT: { code: "TIMEOUT", category: "timeout" as ErrorCategory, retryable: true },

  // Contract
  CONTRACT_VERSION_MISMATCH: {
    code: "CONTRACT_VERSION_MISMATCH",
    category: "contract_mismatch" as ErrorCategory,
    retryable: false,
  },
  UNSUPPORTED_EVENT_VERSION: {
    code: "UNSUPPORTED_EVENT_VERSION",
    category: "contract_mismatch" as ErrorCategory,
    retryable: false,
  },
} as const;

export type ErrorCode = (typeof ErrorCodes)[keyof typeof ErrorCodes]["code"];

export function createError(
  code: ErrorCode,
  message: string,
  details?: Record<string, unknown>
): ErrorContract {
  const definition = Object.values(ErrorCodes).find((e) => e.code === code);
  return {
    code,
    message,
    category: definition?.category ?? "internal",
    retryable: definition?.retryable ?? true,
    details,
  };
}
