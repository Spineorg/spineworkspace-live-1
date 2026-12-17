/**
 * Adaptive Intelligence Core
 *
 * Pure, provider-agnostic, multi-tenant semantic intelligence primitives for:
 * - Pre-inference credential & PII redaction
 * - Semantic schema field/alias/BridgeKey alignment & drift detection
 * - 5D semantic triage scoring & canonical BridgeKey extraction
 * - Structured CollaborationBrief synthesis
 * - Observational outcome tracking & versioned, staged LearnedProfilePatch generation
 */

export interface SemanticFieldMapping {
  source_field: string;
  canonical_field: string;
  match_type: "exact" | "semantic_alias" | "bridge_key" | "token_overlap";
  confidence: number;
  bridge_key?: string;
  lossy_warning?: string;
}

export interface TriageRule {
  id: string;
  pattern: string;
  priority: number;
  route: "memory" | "proposal" | "signal" | "governance";
}

export interface TriageDimensions {
  evidenceQuality: number;
  categoryFit: number;
  novelty: number;
  specificity: number;
  entityLinkage: number;
}

export interface ExtractedBridgeKeys {
  account_id?: string;
  linked_deal_id?: string;
  linked_ticket_id?: string;
  linked_contact_id?: string;
  linked_feature_id?: string;
  linked_initiative_id?: string;
}

export interface SemanticTriageEvaluation {
  sanitizedContent: string;
  redactionsApplied: number;
  route: TriageRule["route"];
  dimensions: TriageDimensions;
  compositeScore: number;
  bridgeKeys: ExtractedBridgeKeys;
  confidence_state: "high_confidence" | "medium_confidence" | "low_confidence";
  review_required: boolean;
  classification_mode: "ai_semantic" | "deterministic_fallback";
}

export type CanonicalBusinessDomain =
  | "Executive"
  | "Sales"
  | "RevOps"
  | "CustomerSuccess"
  | "Support"
  | "Marketing"
  | "Finance"
  | "Operations"
  | "Product"
  | "Engineering"
  | "People"
  | "Legal"
  | "Platform";

export type WorkspaceBoundary = "business" | "personal";
export type WorkspaceDomain = CanonicalBusinessDomain | "Personal";

export interface DomainProposedIntent {
  domain: WorkspaceDomain;
  account_id: string;
  capability_key: string;
  action_type:
    | "dunning"
    | "escalation_pause"
    | "renewal_intervention"
    | "incident_mitigation"
    | "pipeline_progression"
    | "contract_review"
    | "capacity_rebalance"
    | "context_note";
  mutating: boolean;
  summary: string;
}

export interface DomainSpecialistFinding {
  domain: WorkspaceDomain;
  account_id: string;
  work_id: string;
  kpi_family: string;
  severity: "critical" | "high" | "medium" | "low";
  root_cause_hypothesis: string;
  bridge_keys: ExtractedBridgeKeys;
  proposed_intents: DomainProposedIntent[];
  personal_boundary_isolated: boolean;
  confidence_state: "high_confidence" | "medium_confidence" | "low_confidence";
  review_required: boolean;
  redactions_applied: number;
}

export interface CrossDomainConflict {
  account_id: string;
  domains_involved: CanonicalBusinessDomain[];
  conflict_type:
    | "commercial_collection_vs_active_escalation"
    | "expansion_outreach_vs_churn_risk"
    | "mutating_intent_contention";
  summary: string;
  resolution_recommendation: string;
}

export interface CollaborationMessage {
  from: string;
  to: string;
  message: string;
  sent_at: string;
}

export interface CollaborationBrief {
  topic: string;
  participants: string[];
  decisions: string[];
  commitments: string[];
  risks: string[];
  open_questions: string[];
  evidence_refs: string[];
  cross_domain_conflicts: CrossDomainConflict[];
  proposed_intents: DomainProposedIntent[];
  confidence_state: "high_confidence" | "medium_confidence" | "low_confidence";
  review_required: boolean;
  redactions_applied: number;
}

export interface ObservationalOutcomeEvidence {
  work_id?: string;
  kpi_id?: string;
  before_value?: number;
  after_value?: number;
  observed_delta?: number;
  evidence_class: "observational_verified" | "user_feedback_only";
}

export interface LearnedProfilePatch {
  version: number;
  previous_version: number | null;
  tenant_id: string;
  user_id?: string;
  target: "profile" | "prompt" | "routing";
  governance_state: "staging" | "approved" | "rolled_back";
  evidence_class: "observational_verified" | "user_feedback_only";
  preferred_format?: "concise_bullet_brief" | "narrative_memo" | "table_matrix" | "balanced";
  preferred_tone?: "executive_direct" | "analytical_detailed" | "collaborative";
  routing_tier_preference?: "fast" | "balanced" | "deep_reasoning";
  rationale: string;
  evidence_run_ids: string[];
  created_at: string;
}

export interface TuningRun {
  id: string;
  tenant_id: string;
  user_id?: string;
  target: "profile" | "prompt" | "routing";
  feedback?: string;
  outcome?: "better" | "same" | "worse";
  observational_evidence?: ObservationalOutcomeEvidence;
  applied_at: string;
}

const SEMANTIC_ALIAS_GROUPS: ReadonlyArray<{
  canonical: string;
  bridgeKey?: string;
  aliases: readonly string[];
  unitWarningPattern?: RegExp;
  unitWarningText?: string;
}> = [
  {
    canonical: "account_id",
    bridgeKey: "account_id",
    aliases: [
      "account_id",
      "accountid",
      "company_id",
      "companyid",
      "customer_id",
      "customerid",
      "org_id",
      "organization_id",
      "client_id",
      "merchant_id",
      "parent_account_id",
    ],
  },
  {
    canonical: "linked_deal_id",
    bridgeKey: "linked_deal_id",
    aliases: ["linked_deal_id", "deal_id", "dealid", "opportunity_id", "opportunityid", "opp_id"],
  },
  {
    canonical: "linked_ticket_id",
    bridgeKey: "linked_ticket_id",
    aliases: ["linked_ticket_id", "ticket_id", "ticketid", "case_id", "caseid", "issue_id", "incident_id"],
  },
  {
    canonical: "linked_contact_id",
    bridgeKey: "linked_contact_id",
    aliases: ["linked_contact_id", "contact_id", "contactid", "person_id", "lead_id", "primary_contact_id"],
  },
  {
    canonical: "linked_feature_id",
    bridgeKey: "linked_feature_id",
    aliases: ["linked_feature_id", "feature_id", "featureid", "epic_id", "capability_request_id"],
  },
  {
    canonical: "linked_initiative_id",
    bridgeKey: "linked_initiative_id",
    aliases: ["linked_initiative_id", "initiative_id", "project_id", "program_id", "campaign_id"],
  },
  {
    canonical: "arr",
    aliases: [
      "arr",
      "acv",
      "acv_cents",
      "arr_cents",
      "annual_recurring_revenue",
      "annual_contract_value",
      "annual_contract_value_cents",
      "annualrevenue",
    ],
    unitWarningPattern: /cents$/i,
    unitWarningText: "Source field is in cents; divide by 100 when normalizing to canonical ARR.",
  },
  {
    canonical: "mrr",
    aliases: ["mrr", "mrr_cents", "monthly_recurring_revenue", "monthly_recurring_revenue_cents"],
    unitWarningPattern: /cents$/i,
    unitWarningText: "Source field is in cents; divide by 100 when normalizing to canonical MRR.",
  },
  {
    canonical: "amount",
    aliases: [
      "amount",
      "amount_cents",
      "deal_amount",
      "contract_value",
      "total_amount",
      "opportunity_amount",
      "price_cents",
      "value",
    ],
    unitWarningPattern: /cents$/i,
    unitWarningText: "Source field is in cents; divide by 100 when normalizing to canonical amount.",
  },
  {
    canonical: "account_name",
    aliases: [
      "account_name",
      "name",
      "company_name",
      "companyname",
      "organization_name",
      "org_name",
      "client_name",
      "customer_name",
      "hospital_name",
      "merchant_name",
      "vendor_name",
    ],
  },
  {
    canonical: "stage",
    aliases: ["stage", "stagename", "stage_name", "deal_stage", "pipeline_stage", "sales_stage", "lifecycle_stage"],
  },
  {
    canonical: "close_date",
    aliases: ["close_date", "closedate", "expected_close_date", "target_close_date", "closed_at"],
  },
  {
    canonical: "renewal_date",
    aliases: ["renewal_date", "renewaldate", "contract_end_date", "expiration_date", "renews_at"],
  },
  {
    canonical: "health_score",
    aliases: ["health_score", "healthscore", "customer_health", "account_health", "cs_score", "vitality_score"],
  },
  {
    canonical: "owner_id",
    aliases: ["owner_id", "ownerid", "assigned_to", "assignee_id", "csm_id", "ae_id", "account_owner_id"],
  },
];

const CREDENTIAL_FIELD_RE =
  /^(access_token|refresh_token|id_token|client_secret|api_key|apikey|api_secret|private_key|password|password_hash|secret|secret_key|authorization|cookie|session_token|webhook_secret|signing_secret|management_key|.*_(secret|api_key|access_token|refresh_token|private_key|password))$/i;

const INLINE_SECRET_PATTERNS: ReadonlyArray<{ pattern: RegExp; replacement: string }> = [
  { pattern: /\bBearer\s+[A-Za-z0-9._~+/-]{16,}=*/gi, replacement: "[REDACTED_CREDENTIAL]" },
  {
    pattern: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{3,}\b/g,
    replacement: "[REDACTED_CREDENTIAL]",
  },
  {
    pattern:
      /\b(sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{16,}|AIza[0-9A-Za-z_-]{30,})\b/g,
    replacement: "[REDACTED_CREDENTIAL]",
  },
  { pattern: /\b\d{3}-\d{2}-\d{4}\b/g, replacement: "[REDACTED_SSN]" },
];

export function normalizeIdentifier(raw: string): string {
  return raw
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
}

export function redactTriageText(raw: string): { sanitized: string; redactionsApplied: number } {
  let redactionsApplied = 0;
  let sanitized = raw || "";
  for (const { pattern, replacement } of INLINE_SECRET_PATTERNS) {
    sanitized = sanitized.replace(pattern, () => {
      redactionsApplied += 1;
      return replacement;
    });
  }
  return { sanitized, redactionsApplied };
}

export function redactSchemaCandidate(schema: Record<string, unknown>): {
  sanitized: Record<string, unknown>;
  redactionsApplied: number;
} {
  let redactionsApplied = 0;
  const sanitized: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(schema)) {
    if (CREDENTIAL_FIELD_RE.test(k)) {
      redactionsApplied += 1;
      sanitized[k] = "[REDACTED_CREDENTIAL_FIELD]";
    } else if (typeof v === "string" && /\b(Bearer\s+\S+|sk-[A-Za-z0-9_-]{16,}|eyJ[A-Za-z0-9_-]{10,}\.)/i.test(v)) {
      redactionsApplied += 1;
      sanitized[k] = "[REDACTED_CREDENTIAL_VALUE]";
    } else {
      sanitized[k] = v;
    }
  }
  return { sanitized, redactionsApplied };
}

export function resolveCanonicalSemanticGroup(fieldName: string): {
  canonical: string;
  bridgeKey?: string;
  lossyWarning?: string;
} | null {
  const norm = normalizeIdentifier(fieldName);
  for (const group of SEMANTIC_ALIAS_GROUPS) {
    if (group.aliases.includes(norm) || group.canonical === norm) {
      const lossyWarning =
        group.unitWarningPattern && group.unitWarningPattern.test(norm)
          ? group.unitWarningText
          : undefined;
      return {
        canonical: group.canonical,
        bridgeKey: group.bridgeKey,
        lossyWarning,
      };
    }
  }
  return null;
}

export function computeSemanticSchemaAlignment(
  systemFields: string[],
  canonicalFields: string[]
): {
  overlap: string[];
  fieldMappings: SemanticFieldMapping[];
  bridgeKeyMappings: Record<string, string>;
  lossyWarnings: string[];
  overlapRatio: number;
} {
  const overlap: string[] = [];
  const fieldMappings: SemanticFieldMapping[] = [];
  const bridgeKeyMappings: Record<string, string> = {};
  const lossyWarnings: string[] = [];
  const matchedCanonical = new Set<string>();

  for (const sf of systemFields) {
    const sfNorm = normalizeIdentifier(sf);
    const sfGroup = resolveCanonicalSemanticGroup(sf);

    if (sfGroup?.bridgeKey) {
      bridgeKeyMappings[sf] = sfGroup.bridgeKey;
    }

    const exactTarget = canonicalFields.find((cf) => normalizeIdentifier(cf) === sfNorm);
    if (exactTarget) {
      matchedCanonical.add(exactTarget);
      fieldMappings.push({
        source_field: sf,
        canonical_field: exactTarget,
        match_type: sfGroup?.bridgeKey ? "bridge_key" : "exact",
        confidence: 0.98,
        bridge_key: sfGroup?.bridgeKey,
        lossy_warning: sfGroup?.lossyWarning,
      });
      if (sfGroup?.lossyWarning) lossyWarnings.push(sfGroup.lossyWarning);
      continue;
    }

    if (sfGroup) {
      const aliasTarget = canonicalFields.find((cf) => {
        const cfNorm = normalizeIdentifier(cf);
        const cfGroup = resolveCanonicalSemanticGroup(cf);
        return cfNorm === sfGroup.canonical || cfGroup?.canonical === sfGroup.canonical;
      });
      if (aliasTarget) {
        matchedCanonical.add(aliasTarget);
        fieldMappings.push({
          source_field: sf,
          canonical_field: aliasTarget,
          match_type: sfGroup.bridgeKey ? "bridge_key" : "semantic_alias",
          confidence: sfGroup.lossyWarning ? 0.86 : 0.92,
          bridge_key: sfGroup.bridgeKey,
          lossy_warning: sfGroup.lossyWarning,
        });
        if (sfGroup.lossyWarning) lossyWarnings.push(sfGroup.lossyWarning);
        continue;
      }
    }

    const sfTokens = new Set(sfNorm.split("_").filter((t) => t.length > 2));
    if (sfTokens.size > 0) {
      let bestTokenTarget: string | null = null;
      let bestScore = 0;
      for (const cf of canonicalFields) {
        if (matchedCanonical.has(cf)) continue;
        const cfTokens = normalizeIdentifier(cf)
          .split("_")
          .filter((t) => t.length > 2);
        if (cfTokens.length === 0) continue;
        const shared = cfTokens.filter((t) => sfTokens.has(t)).length;
        const score = shared / Math.max(sfTokens.size, cfTokens.length);
        if (score >= 0.5 && score > bestScore) {
          bestScore = score;
          bestTokenTarget = cf;
        }
      }
      if (bestTokenTarget) {
        matchedCanonical.add(bestTokenTarget);
        fieldMappings.push({
          source_field: sf,
          canonical_field: bestTokenTarget,
          match_type: "token_overlap",
          confidence: Number((0.65 + bestScore * 0.2).toFixed(2)),
        });
      }
    }
  }

  for (const cf of matchedCanonical) {
    overlap.push(cf);
  }

  const overlapRatio = overlap.length / Math.max(canonicalFields.length, 1);
  return {
    overlap,
    fieldMappings,
    bridgeKeyMappings,
    lossyWarnings,
    overlapRatio,
  };
}

export function extractTriageBridgeKeys(
  content: string,
  metadata?: Record<string, unknown>
): ExtractedBridgeKeys {
  const keys: ExtractedBridgeKeys = {};
  const meta = metadata ?? {};

  const pickMeta = (candidates: string[]): string | undefined => {
    for (const k of candidates) {
      const v = meta[k];
      if (typeof v === "string" && v.trim()) return v.trim();
    }
    return undefined;
  };

  keys.account_id =
    pickMeta(["account_id", "accountId", "company_id", "customer_id", "org_id"]) ??
    content.match(/\b(?:account|acct|cust)[_:-]([a-zA-Z0-9_-]{2,})\b/i)?.[0];
  keys.linked_deal_id =
    pickMeta(["linked_deal_id", "deal_id", "dealId", "opportunity_id"]) ??
    content.match(/\b(?:deal|opp|opportunity)[_:-]([a-zA-Z0-9_-]{2,})\b/i)?.[0];
  keys.linked_ticket_id =
    pickMeta(["linked_ticket_id", "ticket_id", "ticketId", "case_id", "issue_id"]) ??
    content.match(/\b(?:ticket|tkt|case|inc|issue)[_:-]([a-zA-Z0-9_-]{2,})\b/i)?.[0];
  keys.linked_contact_id =
    pickMeta(["linked_contact_id", "contact_id", "contactId"]) ??
    content.match(/\b(?:contact|person)[_:-]([a-zA-Z0-9_-]{2,})\b/i)?.[0];
  keys.linked_feature_id =
    pickMeta(["linked_feature_id", "feature_id", "featureId"]) ??
    content.match(/\b(?:feature|feat|epic)[_:-]([a-zA-Z0-9_-]{2,})\b/i)?.[0];
  keys.linked_initiative_id =
    pickMeta(["linked_initiative_id", "initiative_id", "project_id"]) ??
    content.match(/\b(?:initiative|init|proj)[_:-]([a-zA-Z0-9_-]{2,})\b/i)?.[0];

  for (const [k, v] of Object.entries(keys)) {
    if (!v) delete keys[k as keyof ExtractedBridgeKeys];
  }
  return keys;
}

export function evaluateSemanticTriage(
  content: string,
  metadata?: Record<string, unknown>,
  rules: TriageRule[] = [],
  existingContents: string[] = []
): SemanticTriageEvaluation {
  const { sanitized, redactionsApplied } = redactTriageText(content);
  const lower = sanitized.toLowerCase();
  const bridgeKeys = extractTriageBridgeKeys(sanitized, metadata);
  const bridgeKeyCount = Object.keys(bridgeKeys).length;

  let route: TriageRule["route"] = "memory";
  let matchedRuleOrIntent = false;

  for (const rule of [...rules].sort((a, b) => b.priority - a.priority)) {
    if (lower.includes(rule.pattern.toLowerCase())) {
      route = rule.route;
      matchedRuleOrIntent = true;
      break;
    }
  }

  if (!matchedRuleOrIntent) {
    if (
      /\b(approve|approval|authorize|permission|escalate|compliance|policy violation|sign-off)\b/i.test(
        sanitized
      )
    ) {
      route = "governance";
      matchedRuleOrIntent = true;
    } else if (
      /\b(decide|propose|proposal|recommend|action plan|next step|dispatch|schedule follow-up)\b/i.test(
        sanitized
      )
    ) {
      route = "proposal";
      matchedRuleOrIntent = true;
    } else if (
      /\b(signal|alert|anomaly|churn|spike|drop|threshold|at-risk|breach|escalation|incident)\b/i.test(
        sanitized
      )
    ) {
      route = "signal";
      matchedRuleOrIntent = true;
    }
  }

  const hasMetricOrNumber = /\b\d+(?:\.\d+)?(?:%|x|k|m|\s*(?:usd|arr|mrr|ms|days|hours|seats))?\b/i.test(
    sanitized
  );
  const wordCount = sanitized.trim().split(/\s+/).filter(Boolean).length;
  const evidenceQuality = Math.min(
    1,
    Number(
      (
        0.35 +
        (hasMetricOrNumber ? 0.25 : 0) +
        (bridgeKeyCount > 0 ? 0.25 : 0) +
        (wordCount >= 8 ? 0.15 : 0)
      ).toFixed(2)
    )
  );
  const categoryFit = matchedRuleOrIntent ? 0.88 : 0.55;
  const isDuplicate = existingContents.some((prev) => prev.trim().toLowerCase() === lower);
  const novelty = isDuplicate ? 0.2 : 0.9;
  const specificity = Math.min(
    1,
    Number((0.3 + Math.min(wordCount / 30, 0.4) + (hasMetricOrNumber ? 0.3 : 0)).toFixed(2))
  );
  const entityLinkage = Math.min(1, Number((0.25 + bridgeKeyCount * 0.35).toFixed(2)));

  const dimensions: TriageDimensions = {
    evidenceQuality,
    categoryFit,
    novelty,
    specificity,
    entityLinkage,
  };

  const compositeScore = Number(
    (
      evidenceQuality * 0.25 +
      categoryFit * 0.2 +
      novelty * 0.15 +
      specificity * 0.2 +
      entityLinkage * 0.2
    ).toFixed(2)
  );

  const confidence_state: SemanticTriageEvaluation["confidence_state"] =
    matchedRuleOrIntent && compositeScore >= 0.75 && bridgeKeyCount > 0
      ? "high_confidence"
      : matchedRuleOrIntent && compositeScore >= 0.6
        ? "medium_confidence"
        : "low_confidence";

  const review_required =
    confidence_state === "low_confidence" ||
    route === "governance" ||
    route === "proposal" ||
    redactionsApplied > 0;

  return {
    sanitizedContent: sanitized,
    redactionsApplied,
    route,
    dimensions,
    compositeScore,
    bridgeKeys,
    confidence_state,
    review_required,
    classification_mode: "deterministic_fallback",
  };
}

const DOMAIN_KPI_FAMILY_MAP: Record<CanonicalBusinessDomain, string> = {
  Executive: "enterprise_goal_trajectory",
  CustomerSuccess: "customer_health_renewal",
  Sales: "pipeline_conversion_velocity",
  RevOps: "forecast_revenue_quality",
  Support: "service_reliability_sla",
  Marketing: "demand_attribution_efficiency",
  Finance: "cash_collections_efficiency",
  Product: "adoption_feature_impact",
  Engineering: "delivery_incident_velocity",
  People: "workforce_capacity_retention",
  Legal: "contract_obligation_compliance",
  Operations: "operational_throughput_sla",
  Platform: "ecosystem_capability_health",
};

export function evaluateDomainSpecialistInvestigation(params: {
  domain: WorkspaceDomain;
  accountId: string;
  workId: string;
  signalSummary: string;
  metadata?: Record<string, unknown>;
}): DomainSpecialistFinding {
  const { sanitized, redactionsApplied } = redactTriageText(params.signalSummary);
  const bridgeKeys = extractTriageBridgeKeys(sanitized, {
    account_id: params.accountId,
    ...params.metadata,
  });
  const effectiveAccountId = bridgeKeys.account_id || params.accountId || "unanchored_account";

  if (params.domain === "Personal") {
    return {
      domain: "Personal",
      account_id: "personal_workspace_only",
      work_id: params.workId,
      kpi_family: "personal_continuity_isolated",
      severity: "low",
      root_cause_hypothesis: `[Personal Boundary] ${sanitized}`,
      bridge_keys: {},
      proposed_intents: [
        {
          domain: "Personal",
          account_id: "personal_workspace_only",
          capability_key: "personal.notes.append",
          action_type: "context_note",
          mutating: false,
          summary: "Update personal workspace note without promoting to organizational Business Context.",
        },
      ],
      personal_boundary_isolated: true,
      confidence_state: "high_confidence",
      review_required: false,
      redactions_applied: redactionsApplied,
    };
  }

  const lower = sanitized.toLowerCase();
  const isCritical = /\b(p1|sev1|outage|breach|churn|overdue 60|critical|blocker)\b/i.test(sanitized);
  const isHigh = /\b(at-risk|escalation|overdue|dunning|delay|drop|spike|warning)\b/i.test(sanitized);
  const severity: DomainSpecialistFinding["severity"] = isCritical
    ? "critical"
    : isHigh
      ? "high"
      : "medium";

  const proposed_intents: DomainProposedIntent[] = [];

  if (params.domain === "Finance" && /\b(overdue|invoice|dunning|collection|unpaid|ar)\b/i.test(lower)) {
    proposed_intents.push({
      domain: "Finance",
      account_id: effectiveAccountId,
      capability_key: "finance.invoice.send_dunning_notice",
      action_type: "dunning",
      mutating: true,
      summary: `Send governed dunning/collection follow-up for ${effectiveAccountId}.`,
    });
  } else if (
    (params.domain === "Support" || params.domain === "Engineering") &&
    /\b(p1|sev1|incident|outage|sla|breach|escalation|ticket)\b/i.test(lower)
  ) {
    proposed_intents.push({
      domain: params.domain,
      account_id: effectiveAccountId,
      capability_key:
        params.domain === "Support"
          ? "support.escalation.mitigate_sla"
          : "engineering.incident.mitigate_p1",
      action_type: "incident_mitigation",
      mutating: true,
      summary: `Mitigate active ${params.domain} escalation/incident on ${effectiveAccountId} and pause commercial collection friction.`,
    });
  } else if (
    params.domain === "CustomerSuccess" &&
    /\b(renewal|churn|health|at-risk|adoption|qbr)\b/i.test(lower)
  ) {
    proposed_intents.push({
      domain: "CustomerSuccess",
      account_id: effectiveAccountId,
      capability_key: "cs.renewal.create_save_plan",
      action_type: "renewal_intervention",
      mutating: true,
      summary: `Launch executive renewal save intervention for ${effectiveAccountId}.`,
    });
  } else if (params.domain === "Sales" && /\b(upsell|expansion|deal|pipeline|quote|proposal)\b/i.test(lower)) {
    proposed_intents.push({
      domain: "Sales",
      account_id: effectiveAccountId,
      capability_key: "sales.deal.advance_expansion",
      action_type: "pipeline_progression",
      mutating: true,
      summary: `Advance expansion/pipeline motion for ${effectiveAccountId}.`,
    });
  } else {
    proposed_intents.push({
      domain: params.domain,
      account_id: effectiveAccountId,
      capability_key: `${params.domain.toLowerCase()}.context.record_finding`,
      action_type: "context_note",
      mutating: false,
      summary: `Record ${params.domain} specialist finding for ${effectiveAccountId}.`,
    });
  }

  return {
    domain: params.domain,
    account_id: effectiveAccountId,
    work_id: params.workId,
    kpi_family: DOMAIN_KPI_FAMILY_MAP[params.domain],
    severity,
    root_cause_hypothesis: `[${params.domain}] ${sanitized}`,
    bridge_keys: bridgeKeys,
    proposed_intents,
    personal_boundary_isolated: false,
    confidence_state: Object.keys(bridgeKeys).length > 0 ? "high_confidence" : "medium_confidence",
    review_required: severity === "critical" || severity === "high" || redactionsApplied > 0,
    redactions_applied: redactionsApplied,
  };
}

export function detectCrossDomainConflicts(
  findings: DomainSpecialistFinding[]
): CrossDomainConflict[] {
  const conflicts: CrossDomainConflict[] = [];
  const businessFindings = findings.filter(
    (f): f is DomainSpecialistFinding & { domain: CanonicalBusinessDomain } =>
      !f.personal_boundary_isolated && f.domain !== "Personal"
  );

  const byAccount = new Map<string, Array<DomainSpecialistFinding & { domain: CanonicalBusinessDomain }>>();
  for (const f of businessFindings) {
    const list = byAccount.get(f.account_id) ?? [];
    list.push(f);
    byAccount.set(f.account_id, list);
  }

  for (const [accountId, acctFindings] of byAccount.entries()) {
    const hasDunning = acctFindings.some((f) =>
      f.proposed_intents.some((i) => i.action_type === "dunning")
    );
    const activeEscalation = acctFindings.filter(
      (f) =>
        (f.domain === "Support" || f.domain === "Engineering" || f.domain === "CustomerSuccess") &&
        (f.severity === "critical" || f.severity === "high") &&
        f.proposed_intents.some(
          (i) => i.action_type === "incident_mitigation" || i.action_type === "renewal_intervention"
        )
    );

    if (hasDunning && activeEscalation.length > 0) {
      const domains = Array.from(
        new Set<CanonicalBusinessDomain>(["Finance", ...activeEscalation.map((e) => e.domain)])
      );
      conflicts.push({
        account_id: accountId,
        domains_involved: domains,
        conflict_type: "commercial_collection_vs_active_escalation",
        summary: `Finance dunning/collection outreach on ${accountId} conflicts with active ${domains
          .filter((d) => d !== "Finance")
          .join("/")} escalation.`,
        resolution_recommendation:
          "Pause automated dunning notice until P1/critical support or renewal escalation is resolved; route unified proposal to TwinOrchestrator for human approval.",
      });
    }

    const hasExpansion = acctFindings.some((f) =>
      f.proposed_intents.some((i) => i.action_type === "pipeline_progression")
    );
    const hasChurnRisk = acctFindings.some(
      (f) =>
        f.domain === "CustomerSuccess" &&
        (f.severity === "critical" || f.severity === "high") &&
        f.proposed_intents.some((i) => i.action_type === "renewal_intervention")
    );

    if (hasExpansion && hasChurnRisk) {
      conflicts.push({
        account_id: accountId,
        domains_involved: ["Sales", "CustomerSuccess"],
        conflict_type: "expansion_outreach_vs_churn_risk",
        summary: `Sales expansion outreach on ${accountId} conflicts with active CustomerSuccess renewal/churn intervention.`,
        resolution_recommendation:
          "Sequence executive renewal stabilization before commercial expansion pitch via TwinOrchestrator.",
      });
    }
  }

  return conflicts;
}

export function synthesizeCollaborationBrief(
  topic: string,
  messages: CollaborationMessage[],
  domainFindings: DomainSpecialistFinding[] = []
): CollaborationBrief {
  let redactionsApplied = 0;
  const participants = new Set<string>();
  const decisions: string[] = [];
  const commitments: string[] = [];
  const risks: string[] = [];
  const openQuestions: string[] = [];
  const evidenceRefs = new Set<string>();

  for (const m of messages) {
    participants.add(m.from);
    if (m.to) participants.add(m.to);
    const { sanitized, redactionsApplied: count } = redactTriageText(m.message);
    redactionsApplied += count;

    const refMatches = sanitized.match(
      /\b(?:account|deal|ticket|sig|signal|kpi|work|goal|doc|kb):[A-Za-z0-9_.-]+\b/gi
    );
    if (refMatches) {
      for (const ref of refMatches) evidenceRefs.add(ref);
    }

    const sentences = sanitized
      .split(/(?<=[.!?])\s+|\n+/)
      .map((s) => s.trim())
      .filter(Boolean);

    for (const sentence of sentences) {
      if (/\b(decided|agreed|approved|confirmed|selected|resolved to)\b/i.test(sentence)) {
        decisions.push(`[${m.from}] ${sentence}`);
      } else if (
        /\b(will|commit|action item|owner:|assigned to|by friday|by tomorrow|next step)\b/i.test(
          sentence
        )
      ) {
        commitments.push(`[${m.from}] ${sentence}`);
      } else if (
        /\b(risk|blocker|blocked|warning|at-risk|churn|delay|concern|vulnerability)\b/i.test(
          sentence
        )
      ) {
        risks.push(`[${m.from}] ${sentence}`);
      } else if (
        sentence.endsWith("?") ||
        /\b(open question|unclear|tbd|need to verify)\b/i.test(sentence)
      ) {
        openQuestions.push(`[${m.from}] ${sentence}`);
      }
    }
  }

  // Synthesize cross-domain conflicts from explicit domainFindings + message content
  const inferredFindings: DomainSpecialistFinding[] = [...domainFindings];
  for (const m of messages) {
    const senderLower = m.from.toLowerCase();
    const accountRef =
      m.message.match(/\baccount:([A-Za-z0-9_.-]+)\b/i)?.[1] ??
      topic.match(/\baccount:([A-Za-z0-9_.-]+)\b/i)?.[1] ??
      "shared_account";
    if (senderLower.includes("finance") && /\b(dunning|overdue|collection|invoice)\b/i.test(m.message)) {
      inferredFindings.push(
        evaluateDomainSpecialistInvestigation({
          domain: "Finance",
          accountId: accountRef,
          workId: `work_collab_${accountRef}`,
          signalSummary: m.message,
        })
      );
    } else if (
      (senderLower.includes("support") || senderLower.includes("eng")) &&
      /\b(p1|sev1|outage|sla|breach|escalation|incident)\b/i.test(m.message)
    ) {
      inferredFindings.push(
        evaluateDomainSpecialistInvestigation({
          domain: senderLower.includes("support") ? "Support" : "Engineering",
          accountId: accountRef,
          workId: `work_collab_${accountRef}`,
          signalSummary: m.message,
        })
      );
    }
  }

  const crossDomainConflicts = detectCrossDomainConflicts(inferredFindings);
  for (const conflict of crossDomainConflicts) {
    risks.push(`[Cross-Domain Conflict] ${conflict.summary}`);
  }

  const proposedIntents = inferredFindings
    .filter((f) => !f.personal_boundary_isolated)
    .flatMap((f) => f.proposed_intents);

  const structuredSignalCount =
    decisions.length + commitments.length + risks.length + openQuestions.length;
  const confidence_state: CollaborationBrief["confidence_state"] =
    messages.length > 0 && structuredSignalCount >= 2 && evidenceRefs.size > 0
      ? "high_confidence"
      : messages.length > 0 && structuredSignalCount >= 1
        ? "medium_confidence"
        : "low_confidence";

  return {
    topic,
    participants: [...participants],
    decisions,
    commitments,
    risks,
    open_questions: openQuestions,
    evidence_refs: [...evidenceRefs],
    cross_domain_conflicts: crossDomainConflicts,
    proposed_intents: proposedIntents,
    confidence_state,
    review_required:
      confidence_state === "low_confidence" ||
      risks.length > 0 ||
      crossDomainConflicts.length > 0 ||
      redactionsApplied > 0,
    redactions_applied: redactionsApplied,
  };
}

export function synthesizeLearnedProfilePatch(params: {
  tenantId: string;
  userId?: string;
  target: "profile" | "prompt" | "routing";
  runs: TuningRun[];
  currentVersion: number;
}): LearnedProfilePatch {
  const targetRuns = params.runs.filter((r) => r.target === params.target);
  const betterRuns = targetRuns.filter((r) => r.outcome === "better");
  const worseRuns = targetRuns.filter((r) => r.outcome === "worse");
  const hasVerifiedObservation = targetRuns.some(
    (r) => r.observational_evidence?.evidence_class === "observational_verified"
  );

  const combinedFeedback = targetRuns
    .map((r) => r.feedback ?? "")
    .join(" ")
    .toLowerCase();

  const preferred_format: LearnedProfilePatch["preferred_format"] =
    /\b(bullet|concise|brief|tldr|short)\b/.test(combinedFeedback)
      ? "concise_bullet_brief"
      : /\b(table|matrix|grid|comparison)\b/.test(combinedFeedback)
        ? "table_matrix"
        : /\b(narrative|memo|detailed|deep)\b/.test(combinedFeedback)
          ? "narrative_memo"
          : "balanced";

  const preferred_tone: LearnedProfilePatch["preferred_tone"] =
    /\b(executive|direct|bottom-line)\b/.test(combinedFeedback)
      ? "executive_direct"
      : /\b(analytical|data|metric|evidence)\b/.test(combinedFeedback)
        ? "analytical_detailed"
        : "collaborative";

  const routing_tier_preference: LearnedProfilePatch["routing_tier_preference"] =
    worseRuns.length > betterRuns.length ? "deep_reasoning" : "balanced";

  const nextVersion = params.currentVersion + 1;
  const rationale =
    params.target === "routing"
      ? worseRuns.length > betterRuns.length
        ? `Observational outcome rate (${betterRuns.length} better vs ${worseRuns.length} worse) indicates higher cognitive reasoning depth is needed for similar work.`
        : `Observational outcome rate (${betterRuns.length} better vs ${worseRuns.length} worse) confirms balanced routing tier meets quality thresholds.`
      : `Synthesized version v${nextVersion} (${preferred_format}, ${preferred_tone}) from ${targetRuns.length} observational runs (${betterRuns.length} positive, ${worseRuns.length} negative).`;

  return {
    version: nextVersion,
    previous_version: params.currentVersion > 0 ? params.currentVersion : null,
    tenant_id: params.tenantId,
    user_id: params.userId,
    target: params.target,
    governance_state: "staging",
    evidence_class: hasVerifiedObservation ? "observational_verified" : "user_feedback_only",
    preferred_format,
    preferred_tone,
    routing_tier_preference,
    rationale,
    evidence_run_ids: targetRuns.slice(0, 10).map((r) => r.id),
    created_at: new Date().toISOString(),
  };
}
