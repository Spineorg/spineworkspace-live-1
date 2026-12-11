/**
 * Runtime Status Contract — Service Health and Status
 *
 * Version: 1.0.0
 */

export type ServiceStatus =
  | "healthy"
  | "degraded"
  | "unhealthy"
  | "starting"
  | "stopping"
  | "unknown";

export interface RuntimeStatusContract {
  /** Service identifier */
  serviceId: string;

  /** Service type */
  serviceType:
    | "spine"
    | "projection-engine"
    | "capability-matrix"
    | "event-bus"
    | "sync-engine"
    | "gateway"
    | "worker";

  /** Current status */
  status: ServiceStatus;

  /** Version */
  version: string;

  /** Deployment timestamp */
  deployedAt: string;

  /** Commit SHA */
  commitSha?: string;

  /** Health checks */
  healthChecks: HealthCheck[];

  /** Metrics summary */
  metrics: RuntimeMetrics;

  /** Active capabilities */
  activeCapabilities: string[];

  /** Known incidents */
  incidents: IncidentSummary[];
}

export interface HealthCheck {
  name: string;
  status: "pass" | "warn" | "fail";
  component: string;
  message?: string;
  checkedAt: string;
}

export interface RuntimeMetrics {
  requestsPerSecond: number;
  averageLatencyMs: number;
  errorRate: number;
  activeConnections: number;
  queueDepth: number;
  memoryUsagePercent: number;
  cpuUsagePercent: number;
}

export interface IncidentSummary {
  id: string;
  severity: "critical" | "major" | "minor";
  title: string;
  startedAt: string;
  status: "investigating" | "identified" | "monitoring" | "resolved";
}
