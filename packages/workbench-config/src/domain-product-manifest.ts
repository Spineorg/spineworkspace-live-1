import {
  CANONICAL_DOMAIN_SHELL_IDS,
  DOMAIN_SHELL_IA_VERSION,
  DOMAIN_SHELL_WORK_MENUS,
  type CanonicalDomainShellId,
} from "./domain-shell-ia";

export const DOMAIN_COMPLETION_GATES = [
  "durable-records",
  "relationships-and-invariants",
  "complete-workflows",
  "branded-entry-and-onboarding",
  "authorized-projections",
  "governed-actions",
  "entitlements-and-activation",
  "publication-and-rollback",
] as const;

export type DomainCompletionGate = (typeof DOMAIN_COMPLETION_GATES)[number];

export interface DomainEntityRequirement {
  readonly id: string;
  readonly ownership: "domain" | "spine-reference" | "projection";
}

export interface DomainWorkflowRequirement {
  readonly id: string;
  readonly consequential: boolean;
}

/**
 * Product requirements only. This declaration never grants record access,
 * activates a product, or selects a release. Those decisions remain with
 * One Access, Gateway, activation, and the release authority.
 */
export interface DomainProductManifest {
  readonly productId: string;
  readonly manifestVersion: string;
  readonly domainId: CanonicalDomainShellId;
  readonly entry: {
    readonly host: string;
    readonly route: string;
    readonly onboardingProfile: string;
  };
  readonly entities: readonly DomainEntityRequirement[];
  readonly workflows: readonly DomainWorkflowRequirement[];
  readonly projections: readonly string[];
  readonly canvasTemplates: readonly string[];
  readonly twin: {
    readonly contextProfile: string;
    readonly proposalPolicy: string;
  };
  readonly requiredCapabilities: readonly string[];
  readonly governancePolicies: readonly string[];
  readonly publication: {
    readonly rolloutChannel: "domain-product";
    readonly compatibilityVersion: string;
  };
}

export interface DomainGateEvidence {
  readonly gate: DomainCompletionGate;
  readonly status: "passed" | "failed" | "blocked";
  readonly evidence: readonly string[];
}

export interface DomainCompletionEvidence {
  readonly productId: string;
  readonly gates: readonly DomainGateEvidence[];
}

export function evaluateDomainCompletion(evidence: DomainCompletionEvidence) {
  const byGate = new Map(evidence.gates.map((item) => [item.gate, item]));
  const missing = DOMAIN_COMPLETION_GATES.filter((gate) => !byGate.has(gate));
  const unpassed = DOMAIN_COMPLETION_GATES.filter((gate) => byGate.get(gate)?.status !== "passed");
  return {
    complete: missing.length === 0 && unpassed.length === 0,
    missing,
    unpassed,
  };
}

function scaffoldManifest(domainId: CanonicalDomainShellId): DomainProductManifest {
  const shell = DOMAIN_SHELL_WORK_MENUS[domainId];
  return {
    productId: `spine-workbench-${domainId}`,
    manifestVersion: "0.1.0-development",
    domainId,
    entry: {
      host: shell.host,
      route: `/workspace/work/${domainId}`,
      onboardingProfile: `${domainId}.v1`,
    },
    entities: [],
    workflows: [],
    projections: [domainId],
    canvasTemplates: shell.domainCanvases,
    twin: {
      contextProfile: domainId,
      proposalPolicy: `${domainId}-governed-actions`,
    },
    requiredCapabilities: ["projection.read", "memory.read"],
    governancePolicies: [],
    publication: {
      rolloutChannel: "domain-product",
      compatibilityVersion: DOMAIN_SHELL_IA_VERSION,
    },
  };
}

export const ACCOUNT_SUCCESS_PRODUCT_MANIFEST: DomainProductManifest = {
  ...scaffoldManifest("account-success"),
  entities: [
    { id: "account", ownership: "spine-reference" },
    { id: "stakeholder", ownership: "projection" },
    { id: "renewal", ownership: "projection" },
    { id: "health-signal", ownership: "projection" },
    { id: "success-plan", ownership: "domain" },
    { id: "success-objective", ownership: "domain" },
    { id: "success-milestone", ownership: "domain" },
    { id: "account-risk", ownership: "domain" },
  ],
  workflows: [
    { id: "customer-onboarding", consequential: false },
    { id: "adoption-review", consequential: false },
    { id: "risk-mitigation", consequential: true },
    { id: "renewal-readiness", consequential: true },
  ],
  projections: ["account-360", "account-health", "renewal", "engagement"],
  requiredCapabilities: [
    "projection.read",
    "memory.read",
    "governance.propose",
    "execution.readback",
  ],
  governancePolicies: ["account-risk-action", "renewal-commitment", "customer-communication"],
};

export const DOMAIN_PRODUCT_MANIFESTS = Object.fromEntries(
  CANONICAL_DOMAIN_SHELL_IDS.map((domainId) => [
    domainId,
    domainId === "account-success" ? ACCOUNT_SUCCESS_PRODUCT_MANIFEST : scaffoldManifest(domainId),
  ])
) as Readonly<Record<CanonicalDomainShellId, DomainProductManifest>>;
