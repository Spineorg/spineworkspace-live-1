import type { TwinProfile, WorkflowDefinition, RoleBinding } from "../types";

export const opsTwins: TwinProfile[] = [
  {
    id: "ops-it-twin",
    label: "IT Ops Twin",
    description:
      "System diagnosis, incident triage, security analysis, and infrastructure recommendations.",
    model: "mimo-v2.5-pro",
    autonomy: "supervised",
    skills: ["ops.system.diagnose"],
  },
];

export const opsWorkflows: WorkflowDefinition[] = [
  {
    id: "incident-response",
    label: "Incident Response",
    description: "Automated incident response and escalation.",
    trigger: "signal",
    capabilityRef: "ops.incident.manage",
    governancePolicy: "allowed",
  },
  {
    id: "access-review",
    label: "Access Review",
    description: "Periodic access review and recertification.",
    trigger: "schedule",
    capabilityRef: "ops.access.provision",
    governancePolicy: "approval_required",
  },
  {
    id: "certificate-renewal",
    label: "Certificate Renewal",
    description: "Auto-renew expiring certificates.",
    trigger: "signal",
    capabilityRef: "ops.runbook.execute",
    governancePolicy: "approval_required",
  },
];

export const opsRoles: RoleBinding[] = [
  {
    roleId: "it-admin",
    label: "IT Administrator",
    permissions: [
      "ops.incident.manage",
      "ops.access.provision",
      "ops.system.diagnose",
      "ops.runbook.execute",
    ],
    defaultViews: ["dashboard", "systems", "incidents", "security", "devices", "access"],
  },
  {
    roleId: "it-manager",
    label: "IT Manager",
    permissions: [
      "ops.incident.manage",
      "ops.access.provision",
      "ops.system.diagnose",
      "ops.runbook.execute",
    ],
    defaultViews: ["dashboard", "systems", "incidents", "security", "analytics", "audits"],
  },
];
