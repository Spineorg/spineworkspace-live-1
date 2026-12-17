/**
 * Schema AI Normalizer
 *
 * Transforms raw connector schemas into canonical entity types using
 * provider-agnostic semantic field alignment, BridgeKey inference,
 * pre-inference credential redaction, and staged governance metadata.
 * Handles OpenAPI, JSON Schema, raw objects, and GraphQL SDL.
 */

import type {
  RawConnectorSchema,
  NormalizedEntityType,
  NormalizedField,
  NormalizedCapability,
  FieldRole,
  CapabilityPolicy,
  EntityRelationship,
} from "./types.js";

const CANONICAL_ENTITY_TYPES = new Set([
  "account",
  "contact",
  "lead",
  "opportunity",
  "deal",
  "task",
  "document",
  "invoice",
  "payment",
  "subscription",
  "case",
  "ticket",
  "event",
  "workflow",
  "approval",
  "memory_item",
  "entity_relationship",
  "generated_insight",
  "lineage",
]);

const SEMANTIC_ENTITY_ALIASES: Record<string, string> = {
  company: "Account",
  companies: "Account",
  organization: "Account",
  organizations: "Account",
  customer: "Account",
  customers: "Account",
  client: "Account",
  clients: "Account",
  vendor: "Account",
  hospital: "Account",
  merchant: "Account",
  deal: "Opportunity",
  deals: "Opportunity",
  opportunities: "Opportunity",
  issue: "Ticket",
  issues: "Ticket",
  incident: "Ticket",
  support_case: "Case",
  person: "Contact",
  people: "Contact",
  subscriber: "Contact",
  bill: "Invoice",
};

const SEMANTIC_FIELD_ALIASES: Array<{
  canonical: string;
  role: FieldRole;
  spineType: NormalizedField["spineType"];
  pattern: RegExp;
  unitConversionWarning?: string;
}> = [
  {
    canonical: "arr",
    role: "monetary",
    spineType: "real",
    pattern: /^(acv_cents|arr_cents|annual_contract_value_cents)$/i,
    unitConversionWarning: "Source monetary field is in cents; divide by 100 when projecting to canonical ARR.",
  },
  {
    canonical: "mrr",
    role: "monetary",
    spineType: "real",
    pattern: /^(mrr_cents|monthly_recurring_revenue_cents)$/i,
    unitConversionWarning: "Source monetary field is in cents; divide by 100 when projecting to canonical MRR.",
  },
  {
    canonical: "amount",
    role: "monetary",
    spineType: "real",
    pattern: /^(amount_cents|price_cents|total_cents|amount_in_cents|deal_value_cents)$/i,
    unitConversionWarning: "Source monetary field is in cents; divide by 100 when projecting to canonical amount.",
  },
  {
    canonical: "arr",
    role: "monetary",
    spineType: "real",
    pattern: /^(arr|acv|annual_recurring_revenue|annual_contract_value|annualrevenue)$/i,
  },
  {
    canonical: "mrr",
    role: "monetary",
    spineType: "real",
    pattern: /^(mrr|monthly_recurring_revenue)$/i,
  },
  {
    canonical: "amount",
    role: "monetary",
    spineType: "real",
    pattern: /^(amount|deal_amount|contract_value|total_amount|opportunity_amount|value|total_price)$/i,
  },
  {
    canonical: "account_name",
    role: "identity",
    spineType: "text",
    pattern: /^(company_name|companyname|organization_name|org_name|client_name|customer_name|account_name|hospital_name|merchant_name|vendor_name)$/i,
  },
  {
    canonical: "stage",
    role: "status",
    spineType: "text",
    pattern: /^(stagename|stage_name|deal_stage|pipeline_stage|sales_stage|lifecycle_stage)$/i,
  },
  {
    canonical: "close_date",
    role: "temporal",
    spineType: "timestamp",
    pattern: /^(closedate|close_date|expected_close_date|target_close_date|closed_at)$/i,
  },
  {
    canonical: "renewal_date",
    role: "temporal",
    spineType: "timestamp",
    pattern: /^(renewal_date|renewaldate|contract_end_date|expiration_date|renews_at)$/i,
  },
  {
    canonical: "health_score",
    role: "score",
    spineType: "real",
    pattern: /^(health_score|healthscore|customer_health|account_health|cs_score|vitality_score)$/i,
  },
  {
    canonical: "owner_id",
    role: "reference",
    spineType: "text",
    pattern: /^(ownerid|owner_id|assigned_to|assignee_id|csm_id|ae_id|account_owner_id)$/i,
  },
];

const BRIDGE_KEY_PATTERNS: Array<{ bridgeKey: string; targetEntity: string; pattern: RegExp }> = [
  {
    bridgeKey: "account_id",
    targetEntity: "Account",
    pattern: /^(account_id|accountid|company_id|companyid|customer_id|customerid|org_id|organization_id|client_id|merchant_id|parent_account_id)$/i,
  },
  {
    bridgeKey: "linked_deal_id",
    targetEntity: "Opportunity",
    pattern: /^(deal_id|dealid|opportunity_id|opportunityid|opp_id|linked_deal_id)$/i,
  },
  {
    bridgeKey: "linked_ticket_id",
    targetEntity: "Ticket",
    pattern: /^(ticket_id|ticketid|case_id|caseid|issue_id|issueid|incident_id|linked_ticket_id)$/i,
  },
  {
    bridgeKey: "linked_contact_id",
    targetEntity: "Contact",
    pattern: /^(contact_id|contactid|person_id|lead_id|requester_id|primary_contact_id|linked_contact_id)$/i,
  },
  {
    bridgeKey: "linked_feature_id",
    targetEntity: "Feature",
    pattern: /^(feature_id|featureid|epic_id|capability_request_id|linked_feature_id)$/i,
  },
  {
    bridgeKey: "linked_initiative_id",
    targetEntity: "Initiative",
    pattern: /^(initiative_id|project_id|program_id|campaign_id|linked_initiative_id)$/i,
  },
  {
    bridgeKey: "linked_contract_id",
    targetEntity: "Contract",
    pattern: /^(contract_id|agreement_id|subscription_id|linked_contract_id)$/i,
  },
  {
    bridgeKey: "linked_invoice_id",
    targetEntity: "Invoice",
    pattern: /^(invoice_id|bill_id|statement_id|linked_invoice_id)$/i,
  },
];

const FIELD_ROLE_PATTERNS: Array<[FieldRole, RegExp]> = [
  ["identity", /^(id|_id|uuid|key|email|name|title|url|slug|code)$/i],
  ["score", /(score|rating|rank|priority|confidence|health|risk)/i],
  ["status", /(status|state|phase|stage|lifecycle|active|enabled|archived)/i],
  ["category", /(type|category|kind|segment|tier|level|department|role)/i],
  ["monetary", /(amount|price|cost|revenue|mrr|arr|acv|value|balance|fee|cents)/i],
  ["temporal", /(date|time|timestamp|created|updated|modified|due|expires|renewal|close)/i],
  ["recency", /(last_|ago|duration|days|hours|minutes|since|elapsed)/i],
  ["count", /(count|total|sum|quantity|num_|number|size|length|seats|licenses)/i],
];

const CREDENTIAL_KEY_RE =
  /^(access_token|refresh_token|id_token|client_secret|api_key|apikey|api_secret|private_key|password|password_hash|secret|secret_key|authorization|cookie|session_token|webhook_secret|signing_secret|management_key|.*_(secret|api_key|access_token|refresh_token|private_key|password))$/i;

const INLINE_CREDENTIAL_RE =
  /\b(Bearer\s+[A-Za-z0-9._~+/-]{16,}=*|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{3,}|sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,})\b/gi;

export function redactSchemaPayload<T = unknown>(input: T): { redacted: T; redactionCount: number } {
  let redactionCount = 0;
  function walk(node: unknown): unknown {
    if (typeof node === "string") {
      return node.replace(INLINE_CREDENTIAL_RE, () => {
        redactionCount += 1;
        return "[REDACTED_CREDENTIAL]";
      });
    }
    if (Array.isArray(node)) {
      return node.map(walk);
    }
    if (node && typeof node === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
        if (CREDENTIAL_KEY_RE.test(k)) {
          redactionCount += 1;
          out[k] = { type: "string", description: "[REDACTED_CREDENTIAL_FIELD]" };
        } else {
          out[k] = walk(v);
        }
      }
      return out;
    }
    return node;
  }
  return { redacted: walk(input) as T, redactionCount };
}

function inferSpineType(rawType: unknown): NormalizedField["spineType"] {
  if (!rawType || typeof rawType !== "string") return "text";
  const lower = rawType.toLowerCase();
  if (lower === "integer" || lower === "int" || lower === "int64") return "integer";
  if (lower === "number" || lower === "float" || lower === "double" || lower === "decimal" || lower === "real")
    return "real";
  if (lower === "boolean") return "text";
  if (lower === "array" || lower === "object") return "json";
  if (lower.includes("date") || lower.includes("time") || lower.includes("timestamp"))
    return "timestamp";
  return "text";
}

function inferFieldRole(fieldName: string): FieldRole {
  for (const [role, pattern] of FIELD_ROLE_PATTERNS) {
    if (pattern.test(fieldName)) return role;
  }
  return "text";
}

function canonicalFieldName(rawName: string): string {
  const snake = rawName
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
  return snake;
}

export function resolveSemanticFieldAlignment(
  rawName: string,
  rawType?: unknown,
  description?: string
): {
  canonical: string;
  semanticCanonical: string;
  role: FieldRole;
  spineType: NormalizedField["spineType"];
  bridgeKeyTarget?: string;
  targetEntity?: string;
  confidence: number;
  lossyWarning?: string;
} {
  const snake = canonicalFieldName(rawName);

  for (const bk of BRIDGE_KEY_PATTERNS) {
    if (bk.pattern.test(snake) || bk.pattern.test(rawName)) {
      return {
        canonical: snake,
        semanticCanonical: bk.bridgeKey,
        role: "reference",
        spineType: "text",
        bridgeKeyTarget: bk.bridgeKey,
        targetEntity: bk.targetEntity,
        confidence: 0.94,
      };
    }
  }

  for (const alias of SEMANTIC_FIELD_ALIASES) {
    if (alias.pattern.test(snake) || alias.pattern.test(rawName)) {
      return {
        canonical: snake,
        semanticCanonical: alias.canonical,
        role: alias.role,
        spineType: alias.spineType,
        confidence: alias.unitConversionWarning ? 0.86 : 0.92,
        lossyWarning: alias.unitConversionWarning,
      };
    }
  }

  // Check description hints for BridgeKey or monetary semantics
  if (description) {
    const descLower = description.toLowerCase();
    if (descLower.includes("account id") || descLower.includes("customer id") || descLower.includes("organization id")) {
      return {
        canonical: snake,
        semanticCanonical: "account_id",
        role: "reference",
        spineType: "text",
        bridgeKeyTarget: "account_id",
        targetEntity: "Account",
        confidence: 0.85,
      };
    }
    if (descLower.includes("in cents")) {
      return {
        canonical: snake,
        semanticCanonical: snake.replace(/_cents$/, ""),
        role: "monetary",
        spineType: "real",
        confidence: 0.82,
        lossyWarning: `Field '${rawName}' description indicates cents; divide by 100 during canonical normalization.`,
      };
    }
  }

  const spineType = inferSpineType(rawType);
  const role = inferFieldRole(snake);
  return {
    canonical: snake,
    semanticCanonical: snake,
    role,
    spineType,
    confidence: role === "text" ? 0.72 : 0.84,
  };
}

function canonicalEntityName(rawName: string): string {
  const cleaned = rawName
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[^a-zA-Z0-9]+/g, " ")
    .trim();
  const snakeKey = cleaned.toLowerCase().replace(/\s+/g, "_");
  if (SEMANTIC_ENTITY_ALIASES[snakeKey]) {
    return SEMANTIC_ENTITY_ALIASES[snakeKey];
  }
  return cleaned
    .split(/\s+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join("");
}

function inferEntityCategory(
  name: string,
  fields: NormalizedField[]
): NormalizedEntityType["category"] {
  const lower = name.toLowerCase();
  if (CANONICAL_ENTITY_TYPES.has(lower) || SEMANTIC_ENTITY_ALIASES[lower]) return "core";
  if (
    fields.length <= 4 &&
    fields.every((f) => f.role === "identity" || f.role === "reference" || f.canonical.includes("_id"))
  )
    return "relationship";
  if (fields.every((f) => f.role === "score" || f.role === "count" || f.role === "monetary"))
    return "metric";
  if (fields.some((f) => f.canonical.includes("content") || f.canonical.includes("body")))
    return "document";
  return "core";
}

function normalizeProperties(properties: Record<string, unknown>): NormalizedField[] {
  return Object.entries(properties).map(([name, prop]) => {
    const p = (prop && typeof prop === "object" ? prop : {}) as Record<string, unknown>;
    const rawType = p?.type || p?.spineType || (typeof prop === "string" ? prop : "string");
    const description = typeof p?.description === "string" ? p.description : undefined;
    const semantic = resolveSemanticFieldAlignment(name, rawType, description);
    return {
      canonical: semantic.canonical,
      semanticCanonical: semantic.semanticCanonical,
      sources: [name],
      spineType: semantic.spineType,
      role: semantic.role,
      required: Boolean(p?.required),
      description,
      bridgeKeyTarget: semantic.bridgeKeyTarget,
      confidence: semantic.confidence,
      lossyWarning: semantic.lossyWarning,
    };
  });
}

function inferRelationships(_entityName: string, fields: NormalizedField[]): EntityRelationship[] {
  const rels: EntityRelationship[] = [];
  const seen = new Set<string>();
  for (const f of fields) {
    if (f.bridgeKeyTarget) {
      const matchedRule = BRIDGE_KEY_PATTERNS.find((b) => b.bridgeKey === f.bridgeKeyTarget);
      const targetEntity = matchedRule?.targetEntity ?? canonicalEntityName(f.bridgeKeyTarget.replace(/^linked_|_id$/g, ""));
      const key = `${targetEntity}:${f.canonical}`;
      if (!seen.has(key)) {
        seen.add(key);
        rels.push({
          targetEntity,
          type: f.bridgeKeyTarget === "account_id" ? "belongs_to" : "references",
          foreignKey: f.canonical,
        });
      }
    } else if (f.canonical.endsWith("_id") && f.canonical !== "id") {
      const targetEntity = canonicalEntityName(f.canonical.replace(/_id$/, ""));
      const key = `${targetEntity}:${f.canonical}`;
      if (!seen.has(key)) {
        seen.add(key);
        rels.push({
          targetEntity,
          type: "references",
          foreignKey: f.canonical,
        });
      }
    }
  }
  return rels;
}

function enrichEntityGovernance(
  entity: Omit<
    NormalizedEntityType,
    "governanceState" | "confidenceState" | "reviewRequired" | "lossyWarnings" | "bridgeKeyMappings"
  >,
  redactionsApplied: number
): NormalizedEntityType {
  const bridgeKeyMappings: Record<string, string> = {};
  const lossyWarnings: string[] = [];

  for (const f of entity.fields) {
    if (f.bridgeKeyTarget) {
      bridgeKeyMappings[f.sources[0] ?? f.canonical] = f.bridgeKeyTarget;
    }
    if (f.lossyWarning) {
      lossyWarnings.push(f.lossyWarning);
    }
  }

  const hasAccountAnchor =
    entity.name.toLowerCase() === "account" ||
    Object.values(bridgeKeyMappings).includes("account_id");
  if (!hasAccountAnchor) {
    lossyWarnings.push(
      `Entity '${entity.sourceName}' has no direct 'account_id' BridgeKey; Account resolution will require secondary join.`
    );
  }

  const avgFieldConfidence =
    entity.fields.length > 0
      ? entity.fields.reduce((sum, f) => sum + (f.confidence ?? 0.75), 0) / entity.fields.length
      : entity.confidence;
  const finalConfidence = Number(((entity.confidence + avgFieldConfidence) / 2).toFixed(2));
  const confidenceState: NormalizedEntityType["confidenceState"] =
    finalConfidence >= 0.85
      ? "high_confidence"
      : finalConfidence >= 0.7
        ? "medium_confidence"
        : "low_confidence";

  return {
    ...entity,
    confidence: finalConfidence,
    governanceState: "staging",
    confidenceState,
    reviewRequired: confidenceState !== "high_confidence" || lossyWarnings.length > 0,
    lossyWarnings,
    bridgeKeyMappings,
    redactionsApplied,
  };
}

function defaultPolicy(sensitivity: "low" | "medium" | "high"): CapabilityPolicy {
  return {
    requiresApproval: sensitivity === "high",
    requiredRoles: [],
    sensitivityLevel: sensitivity,
  };
}

function inferCapabilities(
  connectorId: string,
  entities: NormalizedEntityType[]
): NormalizedCapability[] {
  const caps: NormalizedCapability[] = [];
  for (const e of entities) {
    caps.push(
      {
        name: `get-${e.name}`,
        intent: "read",
        targetType: e.name,
        sourceOperations: [`get${e.sourceName}`],
        inputs: { id: "string" },
        outputs: { result: e.name },
        policy: defaultPolicy("low"),
      },
      {
        name: `list-${e.name}`,
        intent: "read",
        targetType: e.name,
        sourceOperations: [`list${e.sourceName}`],
        inputs: { filter: "object?", limit: "number?" },
        outputs: { results: `${e.name}[]` },
        policy: defaultPolicy("low"),
      },
      {
        name: `search-${e.name}`,
        intent: "search",
        targetType: e.name,
        sourceOperations: [`search${e.sourceName}`],
        inputs: { query: "string" },
        outputs: { results: `${e.name}[]` },
        policy: defaultPolicy("low"),
      }
    );
    if (e.category === "core" || e.category === "document") {
      caps.push(
        {
          name: `create-${e.name}`,
          intent: "write",
          targetType: e.name,
          sourceOperations: [`create${e.sourceName}`],
          inputs: { data: e.name },
          outputs: { result: e.name, id: "string" },
          policy: defaultPolicy("medium"),
        },
        {
          name: `update-${e.name}`,
          intent: "write",
          targetType: e.name,
          sourceOperations: [`update${e.sourceName}`],
          inputs: { id: "string", data: e.name },
          outputs: { result: e.name },
          policy: defaultPolicy("medium"),
        }
      );
    }
  }
  caps.push({
    name: `sync-${connectorId}`,
    intent: "sync",
    targetType: "account",
    sourceOperations: [`sync${connectorId}`],
    inputs: { lastSync: "timestamp?" },
    outputs: { synced: "number" },
    policy: defaultPolicy("high"),
  });
  return caps;
}

function normalizeOpenAPI(schema: any, redactionsApplied: number): NormalizedEntityType[] {
  const defs = schema.definitions || schema.components?.schemas || {};
  return Object.entries(defs)
    .filter(([, def]: [string, any]) => def?.type === "object" || def?.properties)
    .map(([name, def]: [string, any]) => {
      const fields = normalizeProperties(def.properties || {});
      return enrichEntityGovernance(
        {
          name: canonicalEntityName(name),
          sourceName: name,
          category: inferEntityCategory(name, fields),
          fields,
          primaryKey: ["id"],
          relationships: inferRelationships(name, fields),
          confidence: 0.85,
        },
        redactionsApplied
      );
    });
}

function normalizeJSONSchema(schema: any, redactionsApplied: number): NormalizedEntityType[] {
  const entities: NormalizedEntityType[] = [];
  if (schema.type === "object" || schema.properties) {
    const name = schema.title || schema.$id || "Unknown";
    const fields = normalizeProperties(schema.properties || {});
    entities.push(
      enrichEntityGovernance(
        {
          name: canonicalEntityName(name),
          sourceName: name,
          category: inferEntityCategory(name, fields),
          fields,
          primaryKey: ["id"],
          relationships: inferRelationships(name, fields),
          confidence: 0.8,
        },
        redactionsApplied
      )
    );
  }
  if (schema.definitions) {
    for (const [name, def] of Object.entries(schema.definitions) as [string, any][]) {
      if (def?.type === "object" || def?.properties) {
        const fields = normalizeProperties(def.properties || {});
        entities.push(
          enrichEntityGovernance(
            {
              name: canonicalEntityName(name),
              sourceName: name,
              category: inferEntityCategory(name, fields),
              fields,
              primaryKey: ["id"],
              relationships: inferRelationships(name, fields),
              confidence: 0.75,
            },
            redactionsApplied
          )
        );
      }
    }
  }
  return entities;
}

function normalizeRawObjects(schema: any, redactionsApplied: number): NormalizedEntityType[] {
  const entities: NormalizedEntityType[] = [];
  if (Array.isArray(schema)) {
    for (const obj of schema) {
      if (obj && typeof obj === "object" && (obj.name || obj.entityType || obj.type)) {
        const name = obj.name || obj.entityType || obj.type;
        const props = obj.properties || obj.fields || obj.schema || obj;
        const fields = normalizeProperties(typeof props === "object" ? props : {});
        entities.push(
          enrichEntityGovernance(
            {
              name: canonicalEntityName(name),
              sourceName: name,
              category: inferEntityCategory(name, fields),
              fields,
              primaryKey: ["id"],
              relationships: inferRelationships(name, fields),
              confidence: 0.8,
            },
            redactionsApplied
          )
        );
      }
    }
  } else if (schema && typeof schema === "object") {
    for (const [key, value] of Object.entries(schema)) {
      if (typeof value === "object" && value !== null) {
        const fields = normalizeProperties(value as Record<string, unknown>);
        if (fields.length > 0) {
          entities.push(
            enrichEntityGovernance(
              {
                name: canonicalEntityName(key),
                sourceName: key,
                category: inferEntityCategory(key, fields),
                fields,
                primaryKey: ["id"],
                relationships: inferRelationships(key, fields),
                confidence: 0.8,
              },
              redactionsApplied
            )
          );
        }
      }
    }
  }
  return entities;
}

/**
 * Main normalization entry point.
 */
export function normalizeSchema(
  connectorId: string,
  rawSchema: RawConnectorSchema
): { entities: NormalizedEntityType[]; capabilities: NormalizedCapability[] } {
  const { redacted: safeSchema, redactionCount } = redactSchemaPayload(rawSchema.schema);
  let entities: NormalizedEntityType[] = [];
  switch (rawSchema.schemaType) {
    case "openapi":
      entities = normalizeOpenAPI(safeSchema, redactionCount);
      break;
    case "json-schema":
      entities = normalizeJSONSchema(safeSchema, redactionCount);
      break;
    default:
      entities = normalizeRawObjects(safeSchema, redactionCount);
      break;
  }
  return { entities, capabilities: inferCapabilities(connectorId, entities) };
}
