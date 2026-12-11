import type { CapabilityRef } from "../types";

export const engineeringCapabilities: CapabilityRef[] = [
  {
    id: "eng.task.create",
    label: "Create Task",
    description: "Create a new engineering task.",
    plane: "tool",
    governancePolicy: "allowed",
    providerBinding: "pm.task.create",
  },
  {
    id: "eng.incident.manage",
    label: "Manage Incident",
    description: "Update incident status and coordinate response.",
    plane: "tool",
    governancePolicy: "allowed",
    providerBinding: "incident.update",
  },
  {
    id: "eng.code.review",
    label: "Code Review",
    description: "AI-assisted code review and analysis.",
    plane: "cognitive",
    governancePolicy: "allowed",
  },
  {
    id: "eng.architecture.analyze",
    label: "Architecture Analysis",
    description: "Analyze system architecture and dependencies.",
    plane: "cognitive",
    governancePolicy: "allowed",
  },
];
