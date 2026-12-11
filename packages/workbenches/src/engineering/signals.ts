import type { SignalDefinition } from "../types";

export const engineeringSignals: SignalDefinition[] = [
  {
    id: "incident-triggered",
    label: "Incident Triggered",
    severity: "critical",
    source: "incident.status = triggered AND incident.severity IN (sev1, sev2)",
    description: "High-severity incident triggered.",
    autoTriage: true,
  },
  {
    id: "deploy-failure",
    label: "Deploy Failure",
    severity: "high",
    source: "deployment.status = failed",
    description: "Deployment failed.",
    autoTriage: true,
  },
  {
    id: "sprint-at-risk",
    label: "Sprint at Risk",
    severity: "medium",
    source: "sprint.completion < 50% AND sprint.daysRemaining < 3",
    description: "Sprint unlikely to meet commitments.",
  },
];
