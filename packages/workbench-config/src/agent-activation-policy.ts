/**
 * Server-enforceable agent activation policy (ADR-2026-11-02-01).
 *
 * Pure data: the Gateway authorizes activation from the verified work profile
 * with this table, and the web resolver shares the same role→domain map so
 * the two sides cannot drift. Agent ids mirror apps/web/lib/agents/agent-registry.
 */

export const CORE_AGENT_IDS = [
  "triage-bot",
  "spine-twin",
  "hermes",
  "governed-executor",
  "discovery-agent",
  "schema-agent",
  "adaptive-autotuner",
] as const;

export const DOMAIN_AGENT_DOMAINS: Readonly<Record<string, string>> = {
  "founder-twin": "founder",
  "sales-twin": "sales",
  "cs-twin": "cs",
  "marketing-twin": "marketing",
  "finance-twin": "finance",
  "operations-twin": "operations",
  "product-twin": "product",
  "engineering-twin": "engineering",
  "account-success-twin": "account-success",
  "technical-account-success-twin": "technical-account-success",
  "business-intelligence-twin": "business-intelligence",
  "campaigns-twin": "campaigns",
  "knowledge-management-twin": "knowledge-management",
  "revops-twin": "revops",
  "support-twin": "support",
  "brandstore-twin": "brandstore",
  "book-of-records-twin": "book-of-records",
  "ops-twin": "ops",
};

export const ROLE_TO_DOMAIN_MAP: Readonly<Record<string, readonly string[]>> = {
  founder: ["founder", "founderops", "business-intelligence"],
  executive: ["founder", "founderops", "business-intelligence"],
  ceo: ["founder", "founderops"],
  "sales-rep": ["sales", "leads"],
  "sales-manager": ["sales", "leads", "salesops"],
  sales: ["sales", "leads", "salesops"],
  sdr: ["sales", "leads"],
  bdr: ["sales", "leads"],
  "cs-manager": ["cs", "account-success"],
  "account-success": ["cs", "account-success"],
  csm: ["cs", "account-success"],
  "technical-account-success": ["technical-account-success"],
  tam: ["technical-account-success"],
  revops: ["revops", "salesops", "business-intelligence"],
  support: ["support"],
  marketing: ["marketing", "campaigns"],
  content: ["content"],
  service: ["service"],
  finance: ["finance"],
  operations: ["operations", "bizops"],
  ops: ["ops"],
  bizops: ["bizops", "operations"],
  product: ["product"],
  engineering: ["engineering", "productengineering"],
  devops: ["engineering", "ops"],
  hr: ["humanresources"],
  legal: ["legal"],
  personal: ["personal"],
};

/** Core agents plus domain specialists for the role; no role → core only. */
export function authorizedAgentIdsForWorkRole(role: string | null | undefined): string[] {
  const core: string[] = [...CORE_AGENT_IDS];
  if (!role) return core;
  const normalized = role.toLowerCase().trim();
  const domains = ROLE_TO_DOMAIN_MAP[normalized] ?? [normalized];
  const specialists = Object.entries(DOMAIN_AGENT_DOMAINS)
    .filter(([, domain]) => domains.includes(domain))
    .map(([id]) => id);
  return [...core, ...specialists];
}

export type AgentActivationDecision =
  | { ok: true; agents: string[] }
  | { ok: false; unauthorized: string[] };

/** Rejects agents outside the role's fleet and always enforces core agents. */
export function authorizeActivationAgents(
  role: string | null | undefined,
  requested: readonly string[]
): AgentActivationDecision {
  const allowed = new Set(authorizedAgentIdsForWorkRole(role));
  const unauthorized = requested.filter((id) => !allowed.has(id));
  if (unauthorized.length > 0) return { ok: false, unauthorized };
  return { ok: true, agents: [...new Set([...CORE_AGENT_IDS, ...requested])].sort() };
}
