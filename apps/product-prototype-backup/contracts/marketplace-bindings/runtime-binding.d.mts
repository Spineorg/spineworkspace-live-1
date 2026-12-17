export type RuntimeProfile = "development" | "customer_zero" | "external";
export type RuntimeEvidence = { level?: number; predicates?: string[]; evaluatedAt?: string; expiresAt?: string };
export type RuntimeListing = { id: string; kind: string; profiles?: RuntimeProfile[]; evidence?: RuntimeEvidence };
export type RuntimePrincipal = { authenticated: boolean; profileVerified: boolean; profile: RuntimeProfile; tenantId?: string; workspaceId?: string; subjectType?: "user" | "organization"; subjectId?: string };
export type TenantBinding = { status: string; verified: boolean; tenantId: string; workspaceId: string; subjectType?: "user" | "organization"; subjectId?: string; planHash?: string; evidence?: RuntimeEvidence };
export type RuntimeEvaluation = {
  version: string; plane: "runtime"; listingId: string; profile: RuntimeProfile; tenantId: string | null; workspaceId: string | null;
  subjectType: "user" | "organization" | null; subjectId: string | null; state: string; reason: string | null;
  installationEligible: boolean; bound: boolean; execution: { eligible: boolean; state: string; planHash?: string | null };
  missingEvidence?: { level: number; predicates: string[] };
  runtimeGate: { requiredLevel: number; requiredPredicates: string[] };
  evidence?: RuntimeEvidence & { predicates: string[]; evaluatedAt: string | null; expiresAt: string | null };
};
export declare const bindingContract: "spine-profile-bindings.v1";
export declare const profileOrder: RuntimeProfile[];
export declare function runtimeRequirements(profile: RuntimeProfile, kind: string): { requiredLevel: number; requiredPredicates: string[] };
export declare function evaluateRuntimeBinding(input: { listing: RuntimeListing; principal: RuntimePrincipal; binding?: TenantBinding; approval?: { approved: boolean; planHash: string; expiresAt: string }; now?: Date }): RuntimeEvaluation;
