/**
 * Account/Entity Fabric — one business identity across many tools.
 *
 * Canon: docs/canonical/41-CONNECTION-FABRIC-AND-ACCOUNT-ENTITY-FABRIC.md
 * Decision: docs/canonical/adr/ADR-2026-11-13-03-connection-fabric-and-account-entity-fabric.md
 *
 * Two fabrics, two questions:
 *
 *   Connection Fabric      "Which systems can this workspace access?"
 *   Account/Entity Fabric  "Which records in those systems are the same customer?"
 *
 * This module is the second one. It keeps three identities apart:
 *
 *   1. Provider account   the tool container (Salesforce org, HubSpot portal).
 *                         Connectivity owns it. See {@link ProviderAccountRef}.
 *   2. Source record      the tool's own record of a customer (Salesforce
 *                         Account, HubSpot Company, Stripe Customer).
 *                         See {@link AccountSourceRecord}.
 *   3. Canonical Account  the Spine account every projection reasons about.
 *                         See {@link CanonicalAccountIdentity}.
 *
 * Laws enforced here:
 *   - A weak match is never confirmed silently.
 *   - Unifying keeps every source record; it never merges them into one row.
 *   - One source record is confirmed to at most one canonical account.
 *   - Only a confirmed link supplies facts to Account 360.
 *   - Workspace permissions differ. Account identity does not.
 *
 * Declarative contract and pure functions only: no I/O, no provider logic.
 */

import type { AccountLifecycleStage } from "./account-base-schema.js";

// ─────────────────────────────────────────────────────────────────────────────
// 1. Three identities
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Identity 1: the account or container that belongs to the external tool.
 * It is connectivity state (docs/canonical/28 calls it External Account) and
 * is never a customer.
 */
export interface ProviderAccountRef {
  provider: string;
  /** Provider-native container id: Salesforce org id, HubSpot portal id. */
  provider_account_id: string;
}

/**
 * Identity 2: one tool's record of a customer or company.
 *
 * The same fields appear on the Universal Spine Record Envelope as
 * `source_system` / `source_entity_type` / `source_record_id`.
 */
export interface AccountSourceRecord {
  provider: string;
  /** Container the record lives in, once the binding's provider account is resolved. */
  provider_account_id?: string;
  /** The ConnectionBinding the record was observed through. An opaque reference. */
  connection_binding_id: string;
  /** The provider's own record type: "account", "company", "customer", "organization". */
  source_type: string;
  source_id: string;
}

/**
 * Stable key for a source record.
 *
 * The record is scoped by its provider account, not by the binding that
 * reached it, so two bindings into the same Salesforce org see one record.
 * When the provider account is unknown the binding is the only safe scope.
 */
export function sourceRecordKey(source: AccountSourceRecord): string {
  const scope = source.provider_account_id
    ? `account:${source.provider_account_id}`
    : `binding:${source.connection_binding_id}`;
  return [
    source.provider.trim().toLowerCase(),
    scope,
    source.source_type.trim().toLowerCase(),
    source.source_id,
  ]
    .map(encodeURIComponent)
    .join("|");
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. Resolution evidence, strongest first
// ─────────────────────────────────────────────────────────────────────────────

export const RESOLUTION_EVIDENCE_LADDER = [
  "explicit_mapping", // an administrator confirmed the link
  "verified_external_id", // one system stores the other's id for this record
  "canonical_domain",
  "registration_identifier", // legal or company registration number
  "billing_identifier",
  "email_domain",
  "normalized_name_address",
  "relationship_evidence",
  "probabilistic_similarity",
] as const;

export type ResolutionEvidenceKind = (typeof RESOLUTION_EVIDENCE_LADDER)[number];

/** 1 is the strongest rung. */
export function evidenceRank(kind: ResolutionEvidenceKind): number {
  return RESOLUTION_EVIDENCE_LADDER.indexOf(kind) + 1;
}

export interface ResolutionEvidence {
  kind: ResolutionEvidenceKind;
  /** What matched, as a reference such as "domain:acme.com". Never a raw payload. */
  detail?: string;
  /** Who asserted an explicit mapping. Required for `explicit_mapping`. */
  asserted_by?: string;
}

/** The strongest rung present, or null when there is no evidence. */
export function strongestEvidence(
  evidence: readonly ResolutionEvidence[]
): ResolutionEvidenceKind | null {
  let best: ResolutionEvidenceKind | null = null;
  for (const item of evidence) {
    if (best === null || evidenceRank(item.kind) < evidenceRank(best)) best = item.kind;
  }
  return best;
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. Resolution states and the decision
// ─────────────────────────────────────────────────────────────────────────────

/** The state of one link between a source record and a canonical account. */
export type AccountResolutionState =
  | "confirmed" // authoritative: supplies facts and may receive governed writes
  | "suggested" // a candidate waiting for a person
  | "ambiguous" // more than one account fits; a person must choose
  | "rejected" // a person said these are different; never re-proposed
  | "split_required"; // a confirmed link is contested; a person must split or keep

/** What the matcher believes about one candidate account. */
export interface ResolutionCandidate {
  account_id: string;
  /** Confidence that the source record is this account, 0 to 1. Never authority. */
  confidence: number;
  evidence: readonly ResolutionEvidence[];
}

export interface ResolutionPolicy {
  /** Confidence at or above which a link may be confirmed without a person. */
  auto_confirm_threshold: number;
  /** Confidence below which a candidate is not raised for review at all. */
  suggest_threshold: number;
  /**
   * The weakest rung allowed to confirm without a person. A match resting only
   * on weaker evidence is suggested at most, whatever its confidence.
   */
  weakest_auto_confirm_evidence: ResolutionEvidenceKind;
  /** Two candidates closer than this are ambiguous. */
  ambiguity_margin: number;
}

/**
 * Conservative default. The thresholds match the ones the pipeline already
 * uses (0.7 to raise a candidate, 0.95 to act without review). A tenant policy
 * may replace any of them.
 */
export const DEFAULT_RESOLUTION_POLICY: ResolutionPolicy = Object.freeze({
  auto_confirm_threshold: 0.95,
  suggest_threshold: 0.7,
  weakest_auto_confirm_evidence: "billing_identifier",
  ambiguity_margin: 0.1,
});

export type ResolutionDecision =
  | {
      state: "confirmed" | "suggested";
      account_id: string;
      confidence: number;
      resolution_method: ResolutionEvidenceKind;
      evidence: readonly ResolutionEvidence[];
    }
  | { state: "ambiguous"; candidates: readonly ResolutionCandidate[] }
  /** No candidate. Not a link state: the caller may create a new canonical account. */
  | { state: "unmatched" };

/** An explicit mapping nobody asserted is not evidence. */
function counted(evidence: readonly ResolutionEvidence[]): ResolutionEvidence[] {
  return evidence.filter(
    (item) => item.kind !== "explicit_mapping" || Boolean(item.asserted_by?.trim())
  );
}

function isExplicit(candidate: ResolutionCandidate): boolean {
  return candidate.evidence.some((item) => item.kind === "explicit_mapping");
}

/**
 * Decide what a set of candidates means for one source record.
 *
 * `rejected_account_ids` are accounts a person has already said this record is
 * not. They are never proposed again.
 */
export function decideResolution(
  candidates: readonly ResolutionCandidate[],
  policy: ResolutionPolicy = DEFAULT_RESOLUTION_POLICY,
  rejected_account_ids: readonly string[] = []
): ResolutionDecision {
  const rejected = new Set(rejected_account_ids);
  const best = new Map<string, ResolutionCandidate>();
  for (const raw of candidates) {
    const candidate = { ...raw, evidence: counted(raw.evidence) };
    const valid =
      Boolean(candidate.account_id) &&
      Number.isFinite(candidate.confidence) &&
      candidate.confidence >= 0 &&
      candidate.confidence <= 1 &&
      candidate.evidence.length > 0;
    if (!valid || rejected.has(candidate.account_id)) continue;
    const seen = best.get(candidate.account_id);
    const better =
      !seen ||
      (isExplicit(candidate) && !isExplicit(seen)) ||
      (isExplicit(candidate) === isExplicit(seen) && candidate.confidence > seen.confidence);
    if (better) best.set(candidate.account_id, candidate);
  }
  const live = [...best.values()];

  // An administrator's mapping wins. Two conflicting mappings need a person.
  const explicit = live.filter(isExplicit);
  if (explicit.length > 1) return { state: "ambiguous", candidates: explicit };
  if (explicit.length === 1) {
    return {
      state: "confirmed",
      account_id: explicit[0].account_id,
      confidence: 1,
      resolution_method: "explicit_mapping",
      evidence: explicit[0].evidence,
    };
  }

  const ranked = live
    .filter((candidate) => candidate.confidence >= policy.suggest_threshold)
    .sort((a, b) => b.confidence - a.confidence);
  const top = ranked[0];
  if (!top) return { state: "unmatched" };

  // Every live candidate has counted evidence, so a strongest rung exists.
  const rung = (candidate: ResolutionCandidate) =>
    evidenceRank(strongestEvidence(candidate.evidence) as ResolutionEvidenceKind);

  // A close rival makes the match ambiguous, unless its evidence is a weaker
  // kind than the leader's: weaker evidence cannot unseat stronger evidence.
  const rivals = ranked.filter(
    (candidate) =>
      candidate !== top &&
      top.confidence - candidate.confidence < policy.ambiguity_margin &&
      rung(candidate) <= rung(top)
  );
  if (rivals.length > 0) return { state: "ambiguous", candidates: [top, ...rivals] };

  const method = strongestEvidence(top.evidence) as ResolutionEvidenceKind;
  const strongEnough = rung(top) <= evidenceRank(policy.weakest_auto_confirm_evidence);
  return {
    state:
      strongEnough && top.confidence >= policy.auto_confirm_threshold ? "confirmed" : "suggested",
    account_id: top.account_id,
    confidence: top.confidence,
    resolution_method: method,
    evidence: top.evidence,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// 4. Source links: unify without destroying provider identity
// ─────────────────────────────────────────────────────────────────────────────

/** A recorded link between one source record and one canonical account. */
export interface AccountSourceLink {
  account_id: string;
  tenant_id: string;
  source: AccountSourceRecord;
  state: AccountResolutionState;
  resolution_method: ResolutionEvidenceKind;
  confidence: number;
  evidence: readonly ResolutionEvidence[];
  resolved_at: string;
  /** The person or policy that set the state. Required for explicit mappings and rejections. */
  resolved_by?: string;
}

function sameSource(link: AccountSourceLink, tenant_id: string, key: string): boolean {
  return link.tenant_id === tenant_id && sourceRecordKey(link.source) === key;
}

/** Only a confirmed link supplies facts to Account 360 or may receive a governed write. */
export function linkSuppliesContext(link: { state: AccountResolutionState }): boolean {
  return link.state === "confirmed";
}

/** The account a source record is confirmed to, or null. */
export function confirmedAccountFor(
  links: readonly AccountSourceLink[],
  tenant_id: string,
  source: AccountSourceRecord
): string | null {
  const key = sourceRecordKey(source);
  return (
    links.find((link) => sameSource(link, tenant_id, key) && link.state === "confirmed")
      ?.account_id ?? null
  );
}

/**
 * Record a matcher decision for one source record. Returns a new list.
 *
 * - A confirmed link is never moved or removed by a new match. A contrary
 *   match that would itself confirm marks the standing link `split_required`
 *   and is kept beside it as a suggestion for a person.
 * - A rejected pair stays rejected.
 * - Nothing is deleted: superseded candidates remain as recorded links.
 */
export function applyResolution(
  links: readonly AccountSourceLink[],
  tenant_id: string,
  source: AccountSourceRecord,
  decision: ResolutionDecision,
  resolved_at: string
): AccountSourceLink[] {
  if (decision.state === "unmatched") return [...links];

  const key = sourceRecordKey(source);
  const next = [...links];
  const find = (account_id: string) =>
    next.findIndex((link) => sameSource(link, tenant_id, key) && link.account_id === account_id);
  const standing = next.findIndex(
    (link) =>
      sameSource(link, tenant_id, key) &&
      (link.state === "confirmed" || link.state === "split_required")
  );

  const upsert = (
    candidate: ResolutionCandidate,
    state: AccountResolutionState,
    method: ResolutionEvidenceKind
  ) => {
    const at = find(candidate.account_id);
    const existing = at >= 0 ? next[at] : undefined;
    // A person's rejection and a standing confirmed link are not overwritten by a match.
    if (existing && existing.state !== "suggested" && existing.state !== "ambiguous") return;
    const link: AccountSourceLink = {
      account_id: candidate.account_id,
      tenant_id,
      source,
      state,
      resolution_method: method,
      confidence: candidate.confidence,
      evidence: candidate.evidence,
      resolved_at,
    };
    if (at >= 0) next[at] = link;
    else next.push(link);
  };

  if (decision.state === "ambiguous") {
    for (const candidate of decision.candidates) {
      upsert(
        candidate,
        "ambiguous",
        strongestEvidence(candidate.evidence) ?? "probabilistic_similarity"
      );
    }
    return next;
  }

  const candidate: ResolutionCandidate = {
    account_id: decision.account_id,
    confidence: decision.confidence,
    evidence: decision.evidence,
  };
  const contested = standing >= 0 && next[standing].account_id !== decision.account_id;
  if (contested) {
    if (decision.state === "confirmed") {
      next[standing] = { ...next[standing], state: "split_required", resolved_at };
    }
    upsert(candidate, "suggested", decision.resolution_method);
    return next;
  }
  upsert(candidate, decision.state, decision.resolution_method);
  return next;
}

export type LinkChange =
  | { ok: true; links: AccountSourceLink[] }
  | { ok: false; reason: "actor_required" | "confirmed_to_another_account"; account_id?: string };

/**
 * A person confirms that a source record is this account.
 *
 * Refused while the record is confirmed to a different account: that link
 * must be rejected first, so a re-point is always two recorded decisions.
 */
export function confirmSourceLink(
  links: readonly AccountSourceLink[],
  tenant_id: string,
  source: AccountSourceRecord,
  account_id: string,
  actor: string,
  resolved_at: string
): LinkChange {
  if (!actor.trim()) return { ok: false, reason: "actor_required" };
  const key = sourceRecordKey(source);
  const other = links.find(
    (link) =>
      sameSource(link, tenant_id, key) &&
      link.account_id !== account_id &&
      (link.state === "confirmed" || link.state === "split_required")
  );
  if (other) {
    return { ok: false, reason: "confirmed_to_another_account", account_id: other.account_id };
  }
  const confirmed: AccountSourceLink = {
    account_id,
    tenant_id,
    source,
    state: "confirmed",
    resolution_method: "explicit_mapping",
    confidence: 1,
    evidence: [{ kind: "explicit_mapping", asserted_by: actor }],
    resolved_at,
    resolved_by: actor,
  };
  return {
    ok: true,
    links: [
      ...links.filter(
        (link) => !(sameSource(link, tenant_id, key) && link.account_id === account_id)
      ),
      confirmed,
    ],
  };
}

/**
 * A person says a source record is not this account. The decision is kept so
 * the pair is never proposed again. The source record itself is untouched.
 */
export function rejectSourceLink(
  links: readonly AccountSourceLink[],
  tenant_id: string,
  source: AccountSourceRecord,
  account_id: string,
  actor: string,
  resolved_at: string
): LinkChange {
  if (!actor.trim()) return { ok: false, reason: "actor_required" };
  const key = sourceRecordKey(source);
  const at = links.findIndex(
    (link) => sameSource(link, tenant_id, key) && link.account_id === account_id
  );
  const rejected: AccountSourceLink = {
    ...(at >= 0
      ? links[at]
      : {
          account_id,
          tenant_id,
          source,
          resolution_method: "explicit_mapping" as const,
          confidence: 0,
          evidence: [],
        }),
    state: "rejected",
    resolved_at,
    resolved_by: actor,
  };
  const next = [...links];
  if (at >= 0) next[at] = rejected;
  else next.push(rejected);
  return { ok: true, links: next };
}

/** Accounts a person has rejected for this source record. Feed to {@link decideResolution}. */
export function rejectedAccountsFor(
  links: readonly AccountSourceLink[],
  tenant_id: string,
  source: AccountSourceRecord
): string[] {
  const key = sourceRecordKey(source);
  return links
    .filter((link) => sameSource(link, tenant_id, key) && link.state === "rejected")
    .map((link) => link.account_id);
}

/**
 * Invariants over a tenant's links. An empty result means the set is sound.
 */
export function validateSourceLinks(links: readonly AccountSourceLink[]): string[] {
  const errors: string[] = [];
  const confirmed = new Map<string, string>();
  for (const link of links) {
    const key = `${link.tenant_id}|${sourceRecordKey(link.source)}`;
    const label = `${link.source.provider}:${link.source.source_type}:${link.source.source_id}`;
    if (!link.tenant_id || !link.account_id) {
      errors.push(`${label}: a link needs a tenant and a canonical account`);
    }
    if (!Number.isFinite(link.confidence) || link.confidence < 0 || link.confidence > 1) {
      errors.push(`${label}: confidence must be between 0 and 1`);
    }
    if (
      link.source.provider_account_id !== undefined &&
      link.source.provider_account_id === link.source.source_id
    ) {
      errors.push(`${label}: a provider account is not a customer record`);
    }
    if (link.state === "confirmed" || link.state === "split_required") {
      const holder = confirmed.get(key);
      if (holder !== undefined && holder !== link.account_id) {
        errors.push(`${label}: one source record is confirmed to two accounts`);
      }
      confirmed.set(key, link.account_id);
    }
    if (link.state === "rejected" && !link.resolved_by?.trim()) {
      errors.push(`${label}: a rejection must record who decided it`);
    }
    if (
      link.state === "confirmed" &&
      link.resolution_method === "explicit_mapping" &&
      !link.resolved_by?.trim()
    ) {
      errors.push(`${label}: an explicit mapping must record who confirmed it`);
    }
  }
  return errors;
}

// ─────────────────────────────────────────────────────────────────────────────
// 5. The canonical account identity
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The identity record of a canonical account.
 *
 * `account_id` is the same id as `BaseAccount.id`. This is not a second account
 * model: it is the identity, relationship and provenance part of that account.
 * Workbench, Twin and Account 360 address the account by this id and never by
 * a provider's id.
 */
export interface CanonicalAccountIdentity {
  account_id: string;
  tenant_id: string;
  identity: {
    canonical_name: string;
    legal_name?: string;
    primary_domain?: string;
  };
  classifications: {
    lifecycle_stage?: AccountLifecycleStage;
    segment?: string;
    region?: string;
  };
  relationships: {
    parent_account_id?: string;
    subsidiary_account_ids: readonly string[];
    stakeholder_ids: readonly string[];
  };
  source_links: readonly AccountSourceLink[];
  provenance: {
    created_from?: AccountSourceRecord;
    last_resolved_at?: string;
    resolution_method?: ResolutionEvidenceKind;
    confidence?: number;
  };
  status: { active: boolean };
}

export function validateCanonicalAccountIdentity(account: CanonicalAccountIdentity): string[] {
  const errors: string[] = [];
  if (!account.account_id) errors.push("account_id is required");
  if (!account.tenant_id) errors.push("tenant_id is required");
  if (!account.identity.canonical_name.trim()) errors.push("identity.canonical_name is required");
  const { parent_account_id, subsidiary_account_ids } = account.relationships;
  if (parent_account_id === account.account_id) errors.push("an account is not its own parent");
  if (subsidiary_account_ids.includes(account.account_id)) {
    errors.push("an account is not its own subsidiary");
  }
  for (const link of account.source_links) {
    if (link.account_id !== account.account_id || link.tenant_id !== account.tenant_id) {
      errors.push(
        `${link.source.provider}:${link.source.source_id}: link belongs to another account or tenant`
      );
    }
  }
  return [...errors, ...validateSourceLinks(account.source_links)];
}

// ─────────────────────────────────────────────────────────────────────────────
// 6. Facts keep their source
// ─────────────────────────────────────────────────────────────────────────────

/**
 * One observation about an account from one source record. Facts are stored
 * beside the account, not merged into it, so every value shown can name its
 * source, time and evidence.
 */
export interface AccountFact {
  account_id: string;
  tenant_id: string;
  field: string;
  value: string | number | boolean | null;
  currency?: string;
  unit?: string;
  source: AccountSourceRecord;
  observed_at: string;
  confidence?: number;
  evidence_ref?: string;
}

/** The provider that is authoritative for a field: `{ payment_status: "stripe" }`. */
export type FieldSourceAuthority = Readonly<Record<string, string>>;

export interface AccountFactReading {
  field: string;
  /** The value to show, with its source. Null when no confirmed source supplies it. */
  current: AccountFact | null;
  /** Other confirmed sources' values for the same field. Kept, never merged away. */
  alternates: readonly AccountFact[];
  /** True when confirmed sources disagree. */
  conflict: boolean;
}

/**
 * Read one field of an account from its facts.
 *
 * Only facts from a confirmed source record count. When a field has an
 * authoritative provider, only that provider's fact can be current; another
 * source's value is never substituted for it.
 */
export function readAccountFact(
  account: Pick<CanonicalAccountIdentity, "account_id" | "tenant_id" | "source_links">,
  field: string,
  facts: readonly AccountFact[],
  authority: FieldSourceAuthority = {}
): AccountFactReading {
  const confirmed = new Set(
    account.source_links.filter(linkSuppliesContext).map((link) => sourceRecordKey(link.source))
  );
  const when = (fact: AccountFact) => Date.parse(fact.observed_at) || 0;

  // The latest observation per source record. A source's own history is not a conflict.
  const latest = new Map<string, AccountFact>();
  for (const fact of facts) {
    if (
      fact.account_id !== account.account_id ||
      fact.tenant_id !== account.tenant_id ||
      fact.field !== field
    ) {
      continue;
    }
    const key = sourceRecordKey(fact.source);
    if (!confirmed.has(key)) continue;
    const seen = latest.get(key);
    if (!seen || when(fact) > when(seen)) latest.set(key, fact);
  }
  const eligible = [...latest.values()].sort((a, b) => when(b) - when(a));

  const authoritative = authority[field];
  const current =
    (authoritative
      ? eligible.find((fact) => fact.source.provider === authoritative)
      : eligible[0]) ?? null;
  const alternates = eligible.filter((fact) => fact !== current);
  const values = new Set(eligible.map((fact) => JSON.stringify(fact.value)));
  return { field, current, alternates, conflict: values.size > 1 };
}

// ─────────────────────────────────────────────────────────────────────────────
// 7. Workspace permissions differ. Account identity does not.
// ─────────────────────────────────────────────────────────────────────────────

/** One source a workspace can reach through its connections. */
export interface WorkspaceSourceAccess {
  connection_binding_id: string;
  provider: string;
  provider_account_id?: string;
}

export function sourceVisibleInWorkspace(
  source: AccountSourceRecord,
  access: readonly WorkspaceSourceAccess[]
): boolean {
  return access.some(
    (entry) =>
      entry.provider === source.provider &&
      (entry.connection_binding_id === source.connection_binding_id ||
        (entry.provider_account_id !== undefined &&
          entry.provider_account_id === source.provider_account_id))
  );
}

export interface WorkspaceAccountView {
  /** The same canonical id in every workspace. */
  account_id: string;
  tenant_id: string;
  identity: CanonicalAccountIdentity["identity"];
  source_links: AccountSourceLink[];
  facts: AccountFact[];
}

/**
 * What one workspace may see of an account. The workspace's connections narrow
 * the sources and facts. They never change which account it is.
 */
export function projectAccountForWorkspace(
  account: CanonicalAccountIdentity,
  facts: readonly AccountFact[],
  access: readonly WorkspaceSourceAccess[]
): WorkspaceAccountView {
  return {
    account_id: account.account_id,
    tenant_id: account.tenant_id,
    identity: account.identity,
    source_links: account.source_links.filter((link) =>
      sourceVisibleInWorkspace(link.source, access)
    ),
    facts: facts.filter(
      (fact) =>
        fact.account_id === account.account_id &&
        fact.tenant_id === account.tenant_id &&
        sourceVisibleInWorkspace(fact.source, access)
    ),
  };
}
