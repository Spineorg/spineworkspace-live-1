import { Agent, callable } from "agents";
import { requireAgentTenantId } from "../bound-identity";
import type { Env } from "../types";

interface SchemaVersion {
  id: string;
  tenant_id: string;
  entity_type: string;
  schema_json: string;
  created_at: string;
}

interface SchemaState {
  tenant_id: string;
  active_entity_types: string[];
  updated_at: string;
}

export interface SemanticFieldMapping {
  source_field: string;
  canonical_field: string;
  match_type: "exact" | "semantic_alias" | "bridge_key" | "token_overlap";
  confidence: number;
  bridge_key?: string;
  lossy_warning?: string;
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

function normalizeIdentifier(raw: string): string {
  return raw
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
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

    // 1. Exact case-insensitive or snake_case match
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

    // 2. Semantic alias / BridgeKey group match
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

    // 3. Token overlap fallback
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

/**
 * Schema Agent
 * Owns tenant schema registrations, diffs, and mapping suggestions. Reads and
 * writes schema truth through the Pipeline/Spine service binding rather than
 * touching D1 directly, preserving the governed write path.
 */
export class SchemaAgent extends Agent<Env, SchemaState> {
  initialState: SchemaState = {
    tenant_id: "",
    active_entity_types: [],
    updated_at: new Date().toISOString(),
  };

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql`
      CREATE TABLE IF NOT EXISTS schema_registrations (
        id TEXT PRIMARY KEY,
        tenant_id TEXT,
        entity_type TEXT,
        schema_json TEXT,
        provider_schema TEXT,
        created_at TEXT
      )
    `;
  }

  @callable()
  async init(tenantId: string) {
    this.setState({
      ...this.state,
      tenant_id: tenantId,
      updated_at: new Date().toISOString(),
    });
  }

  @callable()
  async register(params: {
    entity_type: string;
    schema: Record<string, unknown>;
    provider_schema?: Record<string, unknown>;
  }) {
    const tenantId = requireAgentTenantId(this.state.tenant_id, "schema-agent");
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const { sanitized: cleanSchema } = redactSchemaCandidate(params.schema);
    const cleanProvider = params.provider_schema
      ? redactSchemaCandidate(params.provider_schema).sanitized
      : undefined;

    this.sql`
      INSERT INTO schema_registrations (id, tenant_id, entity_type, schema_json, provider_schema, created_at)
      VALUES (
        ${id},
        ${tenantId},
        ${params.entity_type},
        ${JSON.stringify(cleanSchema)},
        ${cleanProvider ? JSON.stringify(cleanProvider) : null},
        ${now}
      )
    `;

    const types = new Set([...this.state.active_entity_types, params.entity_type]);
    this.setState({
      ...this.state,
      active_entity_types: Array.from(types),
      updated_at: now,
    });

    return { registered: true, id, entity_type: params.entity_type, tenantId };
  }

  @callable()
  async getSchemaDiff(params: { entity_type: string; candidate: Record<string, unknown> }) {
    const tenantId = requireAgentTenantId(this.state.tenant_id, "schema-agent");
    const { sanitized: safeCandidate, redactionsApplied } = redactSchemaCandidate(params.candidate);
    const rows = this.sql<{ schema_json: string }>`
      SELECT schema_json FROM schema_registrations
      WHERE tenant_id = ${tenantId} AND entity_type = ${params.entity_type}
      ORDER BY created_at DESC
      LIMIT 1
    `;

    const current = rows[0] ? (JSON.parse(rows[0].schema_json) as Record<string, unknown>) : {};
    const candidateKeys = Object.keys(safeCandidate);
    const currentKeys = Object.keys(current);
    const added = candidateKeys.filter((k) => !currentKeys.includes(k));
    const removed = currentKeys.filter((k) => !candidateKeys.includes(k));

    // Detect renamed/aliased fields between removed and added keys
    const renamedCandidates: Array<{
      from: string;
      to: string;
      confidence: number;
      reason: string;
    }> = [];
    const lossyWarnings: string[] = [];

    for (const rem of removed) {
      const remGroup = resolveCanonicalSemanticGroup(rem);
      for (const add of added) {
        const addGroup = resolveCanonicalSemanticGroup(add);
        if (remGroup && addGroup && remGroup.canonical === addGroup.canonical) {
          renamedCandidates.push({
            from: rem,
            to: add,
            confidence: addGroup.lossyWarning ? 0.86 : 0.93,
            reason: `Both fields map to canonical '${remGroup.canonical}'`,
          });
          if (addGroup.lossyWarning) {
            lossyWarnings.push(addGroup.lossyWarning);
          }
        }
      }
    }

    const typeChanges: Array<{ field: string; from: string; to: string }> = [];
    for (const key of candidateKeys.filter((k) => currentKeys.includes(k))) {
      const prevType = typeof current[key];
      const nextType = typeof safeCandidate[key];
      if (prevType !== nextType) {
        typeChanges.push({ field: key, from: prevType, to: nextType });
        lossyWarnings.push(`Field '${key}' changed runtime type from '${prevType}' to '${nextType}'.`);
      }
    }

    return {
      entity_type: params.entity_type,
      added,
      removed,
      current_fields: currentKeys,
      renamed_candidates: renamedCandidates,
      type_changes: typeChanges,
      lossy_warnings: lossyWarnings,
      governance_state: "staging" as const,
      review_required: removed.length > 0 || typeChanges.length > 0 || lossyWarnings.length > 0,
      redactions_applied: redactionsApplied,
    };
  }

  @callable()
  async suggestMapping(params: { system_schema: Record<string, unknown>; entity_type?: string }) {
    const tenantId = requireAgentTenantId(this.state.tenant_id, "schema-agent");
    const { sanitized: safeSystemSchema, redactionsApplied } = redactSchemaCandidate(params.system_schema);
    const rows = this.sql<{ entity_type: string; schema_json: string }>`
      SELECT entity_type, schema_json FROM schema_registrations
      WHERE tenant_id = ${tenantId}
      ORDER BY created_at DESC
    `;

    const systemFields = Object.keys(safeSystemSchema);
    const matches = rows.map((r) => {
      const canonicalFields = Object.keys(JSON.parse(r.schema_json));
      const aligned = computeSemanticSchemaAlignment(systemFields, canonicalFields);
      const avgConfidence =
        aligned.fieldMappings.length > 0
          ? Number(
              (
                aligned.fieldMappings.reduce((sum, m) => sum + m.confidence, 0) /
                aligned.fieldMappings.length
              ).toFixed(2)
            )
          : 0;
      const confidenceState: "high_confidence" | "medium_confidence" | "low_confidence" =
        avgConfidence >= 0.85 && aligned.overlapRatio >= 0.6
          ? "high_confidence"
          : avgConfidence >= 0.7 && aligned.overlapRatio >= 0.35
            ? "medium_confidence"
            : "low_confidence";

      return {
        entity_type: r.entity_type,
        overlap: aligned.overlap,
        overlap_ratio: aligned.overlapRatio,
        field_mappings: aligned.fieldMappings,
        bridge_key_mappings: aligned.bridgeKeyMappings,
        lossy_warnings: aligned.lossyWarnings,
        governance_state: "staging" as const,
        confidence_state: confidenceState,
        review_required: confidenceState !== "high_confidence" || aligned.lossyWarnings.length > 0,
      };
    });

    const best = params.entity_type
      ? matches.find((m) => m.entity_type === params.entity_type)
      : matches.sort((a, b) => b.overlap_ratio - a.overlap_ratio)[0];

    return {
      tenantId,
      best_match: best || null,
      candidates: matches.slice(0, 5),
      governance_state: "staging" as const,
      confidence_state: best?.confidence_state ?? "low_confidence",
      review_required: best ? best.review_required : true,
      redactions_applied: redactionsApplied,
    };
  }

  @callable()
  async getState() {
    return this.state;
  }
}
