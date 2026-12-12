import type { CapabilityRef } from "../types";

export const revopsCapabilities: CapabilityRef[] = [
  {
    id: "revops.forecast.generate",
    label: "Generate Forecast",
    description: "AI-assisted revenue forecast with scenario modeling.",
    plane: "cognitive",
    governancePolicy: "allowed",
  },
  {
    id: "revops.territory.assign",
    label: "Assign Territory",
    description: "Assign or reassign sales territories.",
    plane: "tool",
    governancePolicy: "approval_required",
    providerBinding: "crm.territory.update",
  },
  {
    id: "revops.quota.set",
    label: "Set Quota",
    description: "Set or adjust rep quotas.",
    plane: "tool",
    governancePolicy: "approval_required",
    providerBinding: "crm.quota.update",
  },
  {
    id: "revops.commission.calculate",
    label: "Calculate Commission",
    description: "Calculate commission payouts.",
    plane: "tool",
    governancePolicy: "approval_required",
    providerBinding: "finance.commission.calculate",
  },
];
