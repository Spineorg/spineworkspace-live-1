import type { KPIDefinition } from "../types";

export const opsKPIs: KPIDefinition[] = [
  {
    id: "system-uptime",
    label: "System Uptime",
    unit: "percentage",
    source: "avg(system.uptime)",
    trendDirection: "up_is_good",
    thresholds: { warning: 99.5, critical: 99 },
  },
  {
    id: "open-incidents",
    label: "Open Incidents",
    unit: "count",
    source: "count(incident) WHERE incident.status NOT IN (resolved)",
    trendDirection: "down_is_good",
  },
  {
    id: "mttr-ops",
    label: "MTTR",
    unit: "duration",
    format: "hours",
    source: "avg(incident.resolvedAt - incident.createdAt)",
    trendDirection: "down_is_good",
  },
  {
    id: "patch-compliance",
    label: "Patch Compliance",
    unit: "percentage",
    source: "device.patched / device.total",
    trendDirection: "up_is_good",
    thresholds: { warning: 95, critical: 85 },
  },
];
