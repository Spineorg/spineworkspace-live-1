import type { RuntimeProfile } from "./marketplace-bindings/runtime-binding.mjs";
export type { RuntimeProfile } from "./marketplace-bindings/runtime-binding.mjs";
export const runtimeProfiles: RuntimeProfile[] = ["development", "customer_zero", "external"];
export const profileLabels: Record<RuntimeProfile, string> = { development: "Development", customer_zero: "Customer Zero", external: "External Customer" };

export type CompiledListing = {
  id: string; name: string; market: "internal" | "external"; kind: string; category: string; availability: string; routes: string[];
  evidence: { level: number; predicates: string[]; proofs: string[]; evaluatedAt: string };
  runtimeGate: { requiredLevel: number; requiredPredicates: string[] };
};
export type CompiledProfileBinding = {
  version: string; plane: "compile_time"; profile: RuntimeProfile;
  source: { revision: string; profileDocument: string; liveStatus: string; evidenceEvaluatedAt: string };
  authority: { discoveryOnly: true; installationGranted: false; executionGranted: false; runtimeProfileRequired: true; oneAuthRequired: true; note: string };
  counts: { discoverable: number; installableByCurrentEvidence: number; byKind: Record<string, number> };
  packages: CompiledListing[]; checksum: string;
};
export type CompiledBindingIndex = {
  version: string; plane: "compile_time"; source: { revision: string; liveStatusEvaluatedAt: string };
  profiles: { profile: RuntimeProfile; document: string; discoverable: number; installableByCurrentEvidence: number; checksum: string }[];
  note: string;
};
export type GatewayObservation = {
  state: "observed" | "unavailable"; observedAt: string; source: string; status?: number; latencyMs?: number;
  counts?: Record<string, number>; connectors?: { id: string; name: string; category: string; routes: string[]; availability: string; liveRead: boolean }[];
  reason?: string;
};
export type EntryIntent = "platform" | "workspace" | "ai-host" | "invitation";
export type BusinessObjective = { id: string; label: string; target: string };
export type OnboardingInput = {
  organization: string; businessModel: "product" | "service" | "hybrid"; industry: string; role: string;
  workspace: string; environment: "Development" | "Staging" | "Production";
  operatingProfile: string; focus: string; requestedProfile: RuntimeProfile;
  objectives: BusinessObjective[]; applications: string[]; entryIntent: EntryIntent;
};
export type OnboardingPlan = OnboardingInput & {
  tenantId: string;
  workspaceId: string;
  version: "spine-onboarding-plan.v1"; planHash: string; state: "plan_frozen"; provisioned: false;
  runtimeProfileVerified: boolean; createdAt: string; note: string;
};
