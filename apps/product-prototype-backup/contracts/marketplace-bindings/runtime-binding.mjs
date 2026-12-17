import assert from "node:assert/strict";

export const bindingContract = "spine-profile-bindings.v1";
export const profileOrder = ["development", "customer_zero", "external"];
export const REQUIRED_LEVEL_BY_KIND = { mcp: 5, connector: 5, agent: 5, workflow: 5, capability: 5, service: 4, plugin: 4, package: 3, skill: 3, provider: 4, model: 5 };
export const REQUIRED_LEVEL_BY_PROFILE = { development: 3, customer_zero: 4, external: 5 };
export const REQUIRED_PREDICATES_BY_KIND = {
  mcp: ["contract-verified"], connector: ["tenant-isolation"], capability: ["governance-enforced"],
  workflow: ["governance-enforced", "readback-verified"], agent: ["governance-enforced"],
  provider: ["credential-scope"], model: ["usage-recorded"], service: ["tenant-isolation"],
  plugin: ["credential-scope"], package: [], skill: [],
};
export const REQUIRED_PREDICATES_BY_PROFILE = { development: [], customer_zero: ["tenant-isolation"], external: ["tenant-isolation", "readback-verified"] };

export function runtimeRequirements(profile, kind) {
  assert(profileOrder.includes(profile), `Unknown runtime profile: ${profile}`);
  assert(typeof REQUIRED_LEVEL_BY_KIND[kind] === "number", `Unknown binding kind: ${kind}`);
  return {
    requiredLevel: Math.max(REQUIRED_LEVEL_BY_KIND[kind], REQUIRED_LEVEL_BY_PROFILE[profile]),
    requiredPredicates: [...new Set([...REQUIRED_PREDICATES_BY_KIND[kind], ...REQUIRED_PREDICATES_BY_PROFILE[profile]])].sort(),
  };
}

export function evaluateRuntimeBinding({ listing, principal, binding, approval, now = new Date() }) {
  assert(listing?.id && principal, "A listing and trusted principal are required");
  const gate = runtimeRequirements(principal.profile, listing.kind);
  const base = {
    version: bindingContract, plane: "runtime", listingId: listing.id, profile: principal.profile,
    tenantId: principal.tenantId ?? null, workspaceId: principal.workspaceId ?? null,
    subjectType: principal.subjectType ?? null, subjectId: principal.subjectId ?? null, runtimeGate: gate,
  };
  const deny = (reason, state = "blocked") => ({ ...base, state, reason, installationEligible: false, bound: false, execution: { eligible: false, state: "not_permitted" } });
  if (principal.authenticated !== true) return deny("one_auth_required", "authentication_required");
  if (!principal.profileVerified) return deny("profile_membership_unverified", "authentication_required");
  if (!principal.tenantId || !principal.workspaceId || !principal.subjectId) return deny("runtime_scope_required");
  if (!["user", "organization"].includes(principal.subjectType)) return deny("unsupported_binding_subject");
  if (!(listing.profiles ?? profileOrder).includes(principal.profile)) return deny("listing_outside_profile", "not_discoverable");

  const evidence = binding?.evidence ?? listing.evidence ?? { level: 1, predicates: [] };
  const level = evidence.level ?? 1;
  const predicates = new Set(evidence.predicates ?? []);
  if (evidence.expiresAt && new Date(evidence.expiresAt).getTime() <= now.getTime()) return deny("evidence_expired", "stale");
  if (binding && (binding.tenantId !== principal.tenantId || binding.workspaceId !== principal.workspaceId)) return deny("tenant_scope_mismatch", "denied");
  if (binding?.subjectType && binding.subjectType !== principal.subjectType) return deny("binding_subject_mismatch", "denied");
  if (binding?.subjectId && binding.subjectId !== principal.subjectId) return deny("binding_subject_mismatch", "denied");

  const missingLevel = Math.max(0, gate.requiredLevel - level);
  const missingPredicates = gate.requiredPredicates.filter(item => !predicates.has(item));
  const installationEligible = missingLevel === 0 && missingPredicates.length === 0;
  const bound = installationEligible && binding?.status === "bound" && binding.verified === true;
  const approvalValid = approval?.approved === true && approval.planHash === binding?.planHash && new Date(approval.expiresAt).getTime() > now.getTime();
  const executionEligible = bound && approvalValid;
  return {
    ...base,
    state: bound ? "bound" : installationEligible ? "eligible_unbound" : "evidence_required",
    reason: installationEligible ? null : "runtime_evidence_required",
    installationEligible,
    bound,
    execution: { eligible: executionEligible, state: executionEligible ? "eligible_for_governed_dispatch" : bound ? "approval_required" : "not_permitted", planHash: approvalValid ? approval.planHash : null },
    missingEvidence: { level: missingLevel, predicates: missingPredicates },
    evidence: { level, predicates: [...predicates].sort(), evaluatedAt: evidence.evaluatedAt ?? null, expiresAt: evidence.expiresAt ?? null },
  };
}
