import { Agent, callable } from "agents";
import { requireAgentTenantId } from "../bound-identity";
import type { Env, SessionLogParams } from "../types";
import { emitTriageInput } from "../ecosystem";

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

interface TriageItem {
  id: string;
  kind: SessionLogParams["kind"];
  content: string;
  route: TriageRule["route"];
  status: "open" | "resolved" | "escalated";
  created_at: string;
  resolved_at?: string;
  dimensions?: TriageDimensions;
  bridge_keys?: ExtractedBridgeKeys;
  confidence_state?: SemanticTriageEvaluation["confidence_state"];
  review_required?: boolean;
}

interface TriageState {
  tenant_id: string;
  rules: TriageRule[];
  items: TriageItem[];
  last_sweep_at?: string;
  updated_at: string;
}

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

  // Clean undefined keys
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

  // 1. Route classification (custom rules first, then semantic intent clusters)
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

  // 2. Compute 5D semantic triage dimensions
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
  const isDuplicate = existingContents.some(
    (prev) => prev.trim().toLowerCase() === lower
  );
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

  // Safeguard B: Offline/deterministic classifier without explicit intent match or BridgeKey
  // must report low_confidence and review_required=true so unverified items never silently auto-promote.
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

/**
 * Triage Agent
 * Classifies inbound signals (Twin outputs, connector events, user actions) using
 * pre-inference redaction, 5D semantic triage scoring, and canonical BridgeKey extraction.
 */
export class TriageAgent extends Agent<Env, TriageState> {
  initialState: TriageState = {
    tenant_id: "",
    rules: [
      { id: "approval", pattern: "approve", priority: 100, route: "governance" },
      { id: "decision", pattern: "decide", priority: 90, route: "proposal" },
      { id: "signal", pattern: "signal", priority: 50, route: "signal" },
    ],
    items: [],
    updated_at: new Date().toISOString(),
  };

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql`
      CREATE TABLE IF NOT EXISTS triage_items (
        id TEXT PRIMARY KEY,
        tenant_id TEXT,
        kind TEXT,
        content TEXT,
        route TEXT,
        status TEXT,
        created_at TEXT,
        resolved_at TEXT
      )
    `;
  }

  async onStart() {
    await this.scheduleEvery(60, "sweep", { kind: "scheduled" });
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
  async triage(input: {
    kind: SessionLogParams["kind"];
    content: string;
    source?: string;
    metadata?: Record<string, unknown>;
  }) {
    const tenantId = requireAgentTenantId(this.state.tenant_id, "triage-agent");
    const itemId = crypto.randomUUID();
    const now = new Date().toISOString();
    const kind = input.kind || "twin_session";

    const evaluation = evaluateSemanticTriage(
      input.content,
      input.metadata,
      this.state.rules,
      this.state.items.map((i) => i.content)
    );
    const route = evaluation.route;

    this.sql`
      INSERT INTO triage_items (id, tenant_id, kind, content, route, status, created_at)
      VALUES (${itemId}, ${tenantId}, ${kind}, ${evaluation.sanitizedContent}, ${route}, ${"open"}, ${now})
    `;

    const item: TriageItem = {
      id: itemId,
      kind,
      content: evaluation.sanitizedContent,
      route,
      status: "open",
      created_at: now,
      dimensions: evaluation.dimensions,
      bridge_keys: evaluation.bridgeKeys,
      confidence_state: evaluation.confidence_state,
      review_required: evaluation.review_required,
    };

    this.setState({
      ...this.state,
      items: [item, ...this.state.items].slice(0, 100),
      updated_at: now,
    });

    if (route === "memory" || route === "signal") {
      try {
        await emitTriageInput(this.env, tenantId, {
          session_id: crypto.randomUUID(),
          agent_id: input.source || `triage:${tenantId}`,
          content: evaluation.sanitizedContent,
          kind,
        });
      } catch (err: any) {
        console.error("[TriageAgent] memory pipeline emit failed:", err.message);
      }
    }

    return {
      itemId,
      route,
      status: "open",
      dimensions: evaluation.dimensions,
      compositeScore: evaluation.compositeScore,
      bridgeKeys: evaluation.bridgeKeys,
      confidence_state: evaluation.confidence_state,
      review_required: evaluation.review_required,
      redactions_applied: evaluation.redactionsApplied,
    };
  }

  @callable()
  async addRule(rule: Omit<TriageRule, "id">) {
    const id = crypto.randomUUID();
    const next = [...this.state.rules, { ...rule, id }].sort((a, b) => b.priority - a.priority);
    this.setState({ ...this.state, rules: next, updated_at: new Date().toISOString() });
    return { id, rules: next };
  }

  @callable()
  async resolveItem(params: { item_id: string; action: "resolve" | "escalate" }) {
    const now = new Date().toISOString();
    const status: TriageItem["status"] = params.action === "resolve" ? "resolved" : "escalated";
    this.sql`
      UPDATE triage_items
      SET status = ${status}, resolved_at = ${now}
      WHERE id = ${params.item_id}
    `;
    const updated = this.state.items.map((it) =>
      it.id === params.item_id ? ({ ...it, status, resolved_at: now } as TriageItem) : it
    );
    this.setState({ ...this.state, items: updated, updated_at: now });
    return { item_id: params.item_id, status };
  }

  @callable()
  async getOpenItems() {
    return {
      open: this.state.items.filter((it) => it.status === "open"),
      rules: this.state.rules,
    };
  }

  @callable()
  async sweep(_payload?: { kind?: string }) {
    const tenantId = requireAgentTenantId(this.state.tenant_id, "triage-agent");
    const now = new Date().toISOString();

    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    const fresh = this.state.items.filter(
      (it) =>
        it.status !== "resolved" || new Date(it.resolved_at || it.created_at).getTime() > cutoff
    );

    this.setState({
      ...this.state,
      items: fresh,
      last_sweep_at: now,
      updated_at: now,
    });

    return { tenantId, remaining: fresh.length, swept_at: now };
  }

  private classify(content: string): TriageRule["route"] {
    return evaluateSemanticTriage(content, undefined, this.state.rules).route;
  }
}
