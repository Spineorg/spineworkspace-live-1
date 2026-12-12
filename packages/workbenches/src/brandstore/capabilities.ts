import type { CapabilityRef } from "../types";

export const brandstoreCapabilities: CapabilityRef[] = [
  {
    id: "brand.asset.upload",
    label: "Upload Asset",
    description: "Upload a new brand asset.",
    plane: "tool",
    governancePolicy: "allowed",
    providerBinding: "dam.asset.create",
  },
  {
    id: "brand.compliance.check",
    label: "Brand Compliance Check",
    description: "AI-assisted brand compliance review.",
    plane: "cognitive",
    governancePolicy: "allowed",
  },
];
