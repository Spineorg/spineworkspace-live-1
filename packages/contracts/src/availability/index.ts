/**
 * Availability Contract — Runtime Availability States
 *
 * Version: 1.0.0
 */

export type AvailabilityState =
  | "available"
  | "degraded"
  | "unavailable"
  | "maintenance"
  | "unknown";

export interface AvailabilityContract {
  /** Component identifier */
  componentId: string;

  /** Component type */
  componentType: "capability" | "connector" | "service" | "projection" | "queue" | "stream";

  /** Current availability state */
  state: AvailabilityState;

  /** Reason for current state */
  reason?: string;

  /** Since when this state has been active */
  stateSince: string;

  /** Estimated recovery time */
  estimatedRecoveryAt?: string;

  /** Affected projections */
  affectedProjections?: string[];

  /** Degradation details */
  degradationDetails?: DegradationDetails;
}

export interface DegradationDetails {
  /** Percentage of functionality available */
  functionalityPercent?: number;

  /** Specific features unavailable */
  unavailableFeatures?: string[];

  /** Fallback available */
  fallbackAvailable?: boolean;

  /** Impact scope */
  impactScope: "single_tenant" | "multi_tenant" | "global";
}

export interface AvailabilitySnapshot {
  timestamp: string;
  components: AvailabilityContract[];
}
