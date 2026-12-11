import type { CapabilityRef } from "../types";

export const opsCapabilities: CapabilityRef[] = [
  {
    id: "ops.incident.manage",
    label: "Manage Incident",
    description: "Update incident status and coordinate response.",
    plane: "tool",
    governancePolicy: "allowed",
    providerBinding: "itsm.incident.update",
  },
  {
    id: "ops.access.provision",
    label: "Provision Access",
    description: "Provision or revoke user access.",
    plane: "tool",
    governancePolicy: "approval_required",
    providerBinding: "iam.access.provision",
  },
  {
    id: "ops.system.diagnose",
    label: "System Diagnosis",
    description: "AI-assisted system diagnosis and troubleshooting.",
    plane: "cognitive",
    governancePolicy: "allowed",
  },
  {
    id: "ops.runbook.execute",
    label: "Execute Runbook",
    description: "Execute an operational runbook.",
    plane: "tool",
    governancePolicy: "approval_required",
    providerBinding: "automation.runbook.execute",
  },
];
