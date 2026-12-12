/**
 * Canonical entity relationship contract.
 *
 * Relationships are how Account-relevant context is proven: a ticket,
 * invoice, commitment, renewal, or usage record only contributes to an
 * Account KPI when its association to that Account is verified — not merely
 * asserted by a hint table.
 *
 * The durable rule: every relationship record carries tenant scope (or lives
 * in a tenant-isolated physical partition where cross-tenant identity
 * collision is impossible by construction). A relation without tenant scope
 * is a candidate hint at best — never an authority on association.
 */

/** How two entities are related, in business terms. */
export type EntityLinkRelation =
  | "belongs_to" // ticket belongs to account
  | "related_to" // loose association
  | "owned_by" // work owned by person/team
  | "affects" // event affects entity
  | "committed_to" // commitment made to account
  | "evidence_for"; // record is evidence for a claim/condition

/** Where the association claim came from. */
export type EntityLinkSource =
  | "normalized" // pipeline normalization emitted the link
  | "provider" // the source system asserts the relationship
  | "user" // a human created it
  | "governed_inference"; // system-inferred through a governed process

export type EntityLinkVerification =
  | "verified" // association confirmed against an authoritative source
  | "inferred" // derived — usable for candidate selection, lower confidence
  | "pending" // recorded but not yet confirmed
  | "invalidated"; // once true, now known wrong — must never contribute

/**
 * A first-class, tenant-scoped relationship between two canonical entities.
 */
export interface CanonicalEntityLink {
  linkId: string;

  tenantId: string;

  fromEntityRef: string;
  toEntityRef: string;

  relation: EntityLinkRelation;

  source: EntityLinkSource;
  /** Opaque pointer to the evidence for this association. */
  sourceRef?: string;

  confidence: number;
  verificationStatus: EntityLinkVerification;

  observedAt: string;
  validFrom?: string;
  validTo?: string;

  createdAt: string;
  updatedAt: string;
}

/**
 * Whether a link may supply association for KPI/decisive evaluation.
 * Verified and provider-asserted links are authoritative; inferred links are
 * usable as candidate hints; pending/invalidated links contribute nothing.
 */
export function linkCanSupplyContext(link: {
  verificationStatus: EntityLinkVerification;
}): boolean {
  return link.verificationStatus === "verified";
}

/**
 * Whether a link may nominate a candidate for tenant-scoped re-resolution.
 * Inferred and verified links may hint; pending and invalidated may not.
 */
export function linkCanHint(link: { verificationStatus: EntityLinkVerification }): boolean {
  return link.verificationStatus === "verified" || link.verificationStatus === "inferred";
}

// ── Linkage predicate ───────────────────────────────────────────────────────

/**
 * Minimal shape of a candidate record being tested for association to an
 * anchor entity (e.g. an Account).
 */
export interface LinkableRecord {
  id?: string;
  canonical_id?: string;
  account_id?: unknown;
  data?: Record<string, unknown>;
  [column: string]: unknown;
}

/**
 * Whether a candidate record is verifiably associated with an anchor.
 * Association requires either:
 *   - the record's id appears in the (tenant-scoped) link hint set, or
 *   - the record's own payload references the anchor by id, canonical id, or
 *     name (`account_id`, `accountId`, `account`, `account_ref`,
 *     `account_name`, `parent_id`).
 *
 * Records are never associated by type alone — a ticket that references no
 * account and is named by no link is not the account's, and contributes
 * nothing to its context.
 */
export function isRecordLinkedToAnchor(
  rec: LinkableRecord,
  anchors: ReadonlySet<string>,
  linkIds: ReadonlySet<string>
): boolean {
  if (rec.id && linkIds.has(String(rec.id))) return true;
  if (rec.canonical_id && linkIds.has(String(rec.canonical_id))) return true;
  const data = (rec.data ?? {}) as Record<string, unknown>;
  const refs = [
    rec.account_id,
    data.account_id,
    data.accountId,
    data.account,
    data.account_ref,
    data.account_name,
    data.parent_id,
  ];
  return refs.some((r) => r !== undefined && anchors.has(String(r).toLowerCase()));
}
