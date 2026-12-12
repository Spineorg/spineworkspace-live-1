// ============================================================================
// PROVIDER OBJECT CLASS CLASSIFIER (G-18)
// ============================================================================
// The mapping plane (packages/spine-schema/src/mapping.ts) keys every
// MappingActivation on a ProviderObjectClass. The pipeline previously
// hardcoded 'BUSINESS_ENTITY' when asking the activation store to resolve a
// record. This module supplies the REAL class of a given provider object so
// the pipeline can ask the connector layer "what class is salesforce.contact?"
// rather than assuming BUSINESS_ENTITY.
//
// This is metadata only. Classifying a provider object does NOT invoke,
// authorize, or execute anything (Discovery != execution).
//
// The class union is intentionally duplicated here as a string-literal type so
// the connectors package need not take a dependency on @spineworkspace/spine-schema.
// It MUST stay in sync with ProviderObjectClass in
// packages/spine-schema/src/mapping.ts.
// ============================================================================

/**
 * Classification of a provider object, mirroring
 * `ProviderObjectClass` in @spineworkspace/spine-schema.
 */
export type ProviderObjectClass =
  | "IDENTITY"
  | "BUSINESS_ENTITY"
  | "ACTIVITY"
  | "COMMUNICATION"
  | "DOCUMENT"
  | "TRANSACTION"
  | "FINANCIAL"
  | "WORK_ITEM"
  | "PRODUCT"
  | "ENGINEERING"
  | "ANALYTICS"
  | "PLATFORM";

/** The class returned when a provider object is not registered below. */
export const DEFAULT_PROVIDER_OBJECT_CLASS: ProviderObjectClass = "BUSINESS_ENTITY";

/**
 * A classifier function keyed on (provider, providerObjectName). Returns the
 * ProviderObjectClass or `undefined` when the object is unknown.
 */
export type ProviderObjectClassifier = (
  provider: string,
  providerObjectName: string
) => ProviderObjectClass | undefined;

/**
 * Static registry of well-known (provider, object) -> ProviderObjectClass.
 *
 * Keys are normalized to lowercase. The object name matches the pipeline's
 * `NormalizedRecord.type` (e.g. "account", "contact", "invoice"). Objects not
 * listed fall back to DEFAULT_PROVIDER_OBJECT_CLASS.
 *
 * This map is additive: adding entries never changes existing behavior for
 * objects already covered by an explicit or defaulted class.
 */
export const PROVIDER_OBJECT_CLASS_MAP: Record<string, Record<string, ProviderObjectClass>> = {
  // ── CRM ──────────────────────────────────────────────────────────────────
  salesforce: {
    account: "BUSINESS_ENTITY",
    contact: "IDENTITY",
    lead: "IDENTITY",
    opportunity: "BUSINESS_ENTITY",
    case: "WORK_ITEM",
    task: "WORK_ITEM",
    event: "ACTIVITY",
  },
  hubspot: {
    company: "BUSINESS_ENTITY",
    account: "BUSINESS_ENTITY",
    contact: "IDENTITY",
    deal: "BUSINESS_ENTITY",
    ticket: "WORK_ITEM",
  },
  "zoho-crm": {
    account: "BUSINESS_ENTITY",
    contact: "IDENTITY",
    deal: "BUSINESS_ENTITY",
    lead: "IDENTITY",
  },
  pipedrive: {
    organization: "BUSINESS_ENTITY",
    person: "IDENTITY",
    deal: "BUSINESS_ENTITY",
  },

  // ── Support ────────────────────────────────────────────────────────────────
  zendesk: {
    ticket: "WORK_ITEM",
    user: "IDENTITY",
    organization: "BUSINESS_ENTITY",
  },
  freshdesk: {
    ticket: "WORK_ITEM",
    contact: "IDENTITY",
    company: "BUSINESS_ENTITY",
  },
  intercom: {
    contact: "IDENTITY",
    conversation: "COMMUNICATION",
    company: "BUSINESS_ENTITY",
  },

  // ── Communication ──────────────────────────────────────────────────────────
  slack: {
    message: "COMMUNICATION",
    channel: "PLATFORM",
    user: "IDENTITY",
  },
  gmail: {
    message: "COMMUNICATION",
    thread: "COMMUNICATION",
    email: "COMMUNICATION",
  },
  outlook: {
    message: "COMMUNICATION",
    event: "ACTIVITY",
  },

  // ── Finance / Accounting ─────────────────────────────────────────────────
  stripe: {
    customer: "IDENTITY",
    invoice: "FINANCIAL",
    charge: "TRANSACTION",
    subscription: "FINANCIAL",
    payment: "TRANSACTION",
  },
  quickbooks: {
    customer: "IDENTITY",
    invoice: "FINANCIAL",
    payment: "TRANSACTION",
    vendor: "BUSINESS_ENTITY",
  },
  xero: {
    contact: "IDENTITY",
    invoice: "FINANCIAL",
    payment: "TRANSACTION",
  },
  razorpay: {
    payment: "TRANSACTION",
    invoice: "FINANCIAL",
    customer: "IDENTITY",
  },

  // ── E-commerce ─────────────────────────────────────────────────────────────
  shopify: {
    customer: "IDENTITY",
    order: "TRANSACTION",
    product: "PRODUCT",
  },
  woocommerce: {
    customer: "IDENTITY",
    order: "TRANSACTION",
    product: "PRODUCT",
  },

  // ── Engineering / Project Management ─────────────────────────────────────
  jira: {
    issue: "WORK_ITEM",
    project: "WORK_ITEM",
  },
  linear: {
    issue: "WORK_ITEM",
    project: "WORK_ITEM",
  },
  github: {
    issue: "ENGINEERING",
    pull_request: "ENGINEERING",
    repository: "ENGINEERING",
    commit: "ENGINEERING",
  },
  gitlab: {
    issue: "ENGINEERING",
    merge_request: "ENGINEERING",
    project: "ENGINEERING",
  },

  // ── Productivity / Documents ───────────────────────────────────────────────
  notion: {
    page: "DOCUMENT",
    file: "DOCUMENT",
    database: "PLATFORM",
  },
  "google-drive": {
    file: "DOCUMENT",
    folder: "PLATFORM",
  },
  "google-calendar": {
    event: "ACTIVITY",
  },

  // ── Analytics ───────────────────────────────────────────────────────────────
  "google-analytics": {
    report: "ANALYTICS",
    event: "ANALYTICS",
  },
  mixpanel: {
    event: "ANALYTICS",
  },
  amplitude: {
    event: "ANALYTICS",
  },
};

/**
 * Classify a provider object into its ProviderObjectClass using the static
 * map. Returns `undefined` when the (provider, object) pair is unknown so the
 * caller can decide the fallback explicitly.
 *
 * Lookups are case-insensitive on both provider and object name.
 */
export function classifyProviderObject(
  provider: string,
  providerObjectName: string
): ProviderObjectClass | undefined {
  if (!provider || !providerObjectName) return undefined;
  const providerKey = provider.toLowerCase();
  const objectKey = providerObjectName.toLowerCase();
  return PROVIDER_OBJECT_CLASS_MAP[providerKey]?.[objectKey];
}

/**
 * Classify a provider object, falling back to `fallback`
 * (default DEFAULT_PROVIDER_OBJECT_CLASS) when the pair is unknown.
 */
export function classifyProviderObjectOrDefault(
  provider: string,
  providerObjectName: string,
  fallback: ProviderObjectClass = DEFAULT_PROVIDER_OBJECT_CLASS
): ProviderObjectClass {
  return classifyProviderObject(provider, providerObjectName) ?? fallback;
}
