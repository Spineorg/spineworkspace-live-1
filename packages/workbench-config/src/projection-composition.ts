/**
 * Projection composition: domain, role and cross-domain.
 *
 * Canon: docs/canonical/42-ROLE-AND-CROSS-DOMAIN-PROJECTION.md
 * Decision: docs/canonical/adr/ADR-2026-11-13-05-role-and-cross-domain-projection.md
 *
 * Three lenses compose one Workbench projection:
 *
 *   Domain projection        the business area being worked in.
 *                            Carried by the existing `ProjectionManifest`.
 *   Role projection          the responsibility a person carries.
 *                            See {@link RoleProjectionContract}.
 *   Cross-domain projection  bounded context from other domains that the
 *                            current Work needs. See {@link ComposedProjectionManifest}.
 *
 * The user does not change systems to work across domains. The projection
 * changes around the same Work, entities, evidence and continuity.
 *
 * Nothing here grants access. A role contract and a manifest are ceilings: the
 * result is what they request, narrowed by what the authority boundary already
 * decided. Composition is pure and deterministic.
 */

import { canonicalDomainIds } from "./domain-resolution";

/** The layers of one Workbench projection, in composition order. */
export const WORKBENCH_PROJECTION_LAYERS = [
  "base_workbench",
  "tenant",
  "workspace",
  "primary_domain",
  "role",
  "cross_domain",
  "entity",
  "work",
  "connection",
  "capability",
  "governance",
  "continuity",
  "user_preferences",
] as const;

export type WorkbenchProjectionLayer = (typeof WORKBENCH_PROJECTION_LAYERS)[number];

/** What the Projection Engine must be told to compose a projection. */
export const PROJECTION_ENGINE_DIMENSIONS = [
  "tenant",
  "workspace",
  "principal",
  "role",
  "primary_domain",
  "participating_domains",
  "entity",
  "work",
  "relationship",
  "context",
  "authority",
  "capability",
  "connection",
  "policy",
  "continuity",
] as const;

// ─────────────────────────────────────────────────────────────────────────────
// Declarative contracts
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The responsibility lens of one role, in four layers: what it sees
 * (`crossDomains`), what work is its own (`primaryDomains`), what it can do
 * (`capabilities.allow`), and what needs approval or is refused
 * (`capabilities.approvalRequired`, `capabilities.deny`).
 */
export interface RoleProjectionContract {
  role: string;
  /** The domains this role works in. */
  primaryDomains: readonly string[];
  /** Bounded sections of adjacent domains. `"*"` means every section. */
  crossDomains: Readonly<Record<string, { readonly visibility: readonly string[] }>>;
  /** Semantic capability ids. A trailing `.*` matches a family. */
  capabilities: {
    readonly allow: readonly string[];
    readonly approvalRequired: readonly string[];
    readonly deny: readonly string[];
  };
}

/**
 * One declared projection: a primary domain seen by given roles, for given
 * kinds of Work and entities, with the sections it pulls from each domain.
 */
export interface ComposedProjectionManifest {
  id: string;
  primaryDomain: string;
  roles: readonly string[];
  /** Kinds of Work this projection serves. Empty means it needs no active Work. */
  workTypes: readonly string[];
  /** Entity types it opens on. Empty means any. */
  entities: readonly string[];
  /** Domain to sections. The primary domain's own sections are listed here too. */
  include: Readonly<Record<string, readonly string[]>>;
  actions: readonly string[];
  /** Actions that always need approval, whatever the role allows. */
  governedActions: readonly string[];
}

// ─────────────────────────────────────────────────────────────────────────────
// Request, authority and result
// ─────────────────────────────────────────────────────────────────────────────

export interface ProjectionCompositionRequest {
  tenantId: string;
  workspaceId: string;
  principalId: string;
  roleIds: readonly string[];
  /** Requested by the entry host or work profile. A request, never a grant. */
  primaryDomain: string;
  /** The canonical entity in focus. Its id is the same on every host. */
  entity?: { id: string; type: string } | null;
  work?: {
    id: string;
    type: string;
    primaryDomain: string;
    participatingDomains: readonly string[];
  } | null;
}

/** Supplied only by the authenticated authority boundary. */
export interface ProjectionCompositionAuthority {
  /**
   * Domain to the sections this principal may read. `"*"` means every section.
   * A domain that is absent is not visible at all.
   */
  domainVisibility: Readonly<Record<string, readonly string[]>>;
  /** Capabilities effective for this principal in this workspace now. */
  effectiveCapabilities: readonly string[];
  /** Capabilities that policy says need approval now. */
  approvalRequiredCapabilities: readonly string[];
}

export interface ComposedDomainSections {
  domain: string;
  origin: "primary" | "cross_domain";
  sections: string[];
}

export interface ComposedAction {
  id: string;
  mode: "allowed" | "approval_required";
}

export type WithheldReason =
  | "outside_role" // the role contract does not include it
  | "denied_for_role" // the role contract refuses it
  | "not_participating" // the domain takes no part in the current Work
  | "not_authorized"; // the authority boundary does not allow it

export interface WithheldItem {
  kind: "section" | "action";
  id: string;
  domain?: string;
  reason: WithheldReason;
}

export type ComposedProjectionStatus =
  | "composed"
  /** No role and manifest fit this domain, entity and Work. */
  | "no_projection"
  /** The principal may not see the requested primary domain. Nothing is disclosed. */
  | "forbidden";

export interface ComposedProjection {
  status: ComposedProjectionStatus;
  projectionId: string | null;
  role: string | null;
  primaryDomain: string;
  tenantId: string;
  workspaceId: string;
  principalId: string;
  /** Passed through unchanged. A projection never renames an entity or a Work. */
  entity: { id: string; type: string } | null;
  work: { id: string; type: string } | null;
  sections: ComposedDomainSections[];
  actions: ComposedAction[];
  /** What the manifest asked for and did not get, for server-side explanation. */
  withheld: WithheldItem[];
}

// ─────────────────────────────────────────────────────────────────────────────
// Composition
// ─────────────────────────────────────────────────────────────────────────────

function token(value: string): string {
  return value.trim().toLowerCase().replaceAll("_", "-");
}

function domainId(value: string): string {
  return canonicalDomainIds([value])[0] ?? token(value);
}

/** An exact id, a family (`renewal.*`) or everything (`*`). */
function matches(patterns: readonly string[], id: string): boolean {
  return patterns.some(
    (pattern) =>
      pattern === "*" ||
      pattern === id ||
      (pattern.endsWith(".*") && id.startsWith(pattern.slice(0, -1)))
  );
}

function listed(sections: readonly string[] | undefined, section: string): boolean {
  return Boolean(sections && (sections.includes("*") || sections.includes(section)));
}

function byDomain<T>(record: Readonly<Record<string, T>>): Map<string, T> {
  return new Map(Object.entries(record).map(([domain, value]) => [domainId(domain), value]));
}

interface Selection {
  contract: RoleProjectionContract;
  manifest: ComposedProjectionManifest;
  specificity: number;
}

function select(
  request: ProjectionCompositionRequest,
  primaryDomain: string,
  contracts: readonly RoleProjectionContract[],
  manifests: readonly ComposedProjectionManifest[]
): Selection | null {
  const roles = new Set(request.roleIds.map(token));
  const selections: Selection[] = [];
  for (const contract of contracts) {
    if (!roles.has(token(contract.role))) continue;
    if (!contract.primaryDomains.map(domainId).includes(primaryDomain)) continue;
    for (const manifest of manifests) {
      if (domainId(manifest.primaryDomain) !== primaryDomain) continue;
      if (!manifest.roles.map(token).includes(token(contract.role))) continue;
      const servesWork = manifest.workTypes.length > 0;
      if (servesWork && !(request.work && manifest.workTypes.includes(request.work.type))) continue;
      const namesEntities = manifest.entities.length > 0;
      if (namesEntities && request.entity && !manifest.entities.includes(request.entity.type)) {
        continue;
      }
      selections.push({
        contract,
        manifest,
        specificity: (servesWork ? 2 : 0) + (namesEntities && request.entity ? 1 : 0),
      });
    }
  }
  selections.sort(
    (a, b) => b.specificity - a.specificity || a.manifest.id.localeCompare(b.manifest.id)
  );
  return selections[0] ?? null;
}

/**
 * Compose the projection for one request.
 *
 * The same entity and Work compose differently for different roles and
 * primary domains. Their ids never change.
 */
export function composeProjection(
  request: ProjectionCompositionRequest,
  authority: ProjectionCompositionAuthority,
  contracts: readonly RoleProjectionContract[],
  manifests: readonly ComposedProjectionManifest[]
): ComposedProjection {
  const primaryDomain = domainId(request.primaryDomain);
  const base: ComposedProjection = {
    status: "no_projection",
    projectionId: null,
    role: null,
    primaryDomain,
    tenantId: request.tenantId,
    workspaceId: request.workspaceId,
    principalId: request.principalId,
    entity: request.entity ? { id: request.entity.id, type: request.entity.type } : null,
    work: request.work ? { id: request.work.id, type: request.work.type } : null,
    sections: [],
    actions: [],
    withheld: [],
  };

  const visible = byDomain(authority.domainVisibility);
  if (!visible.has(primaryDomain)) return { ...base, status: "forbidden" };

  const participating = request.work
    ? new Set([request.work.primaryDomain, ...request.work.participatingDomains].map(domainId))
    : null;
  // A domain that takes no part in the Work has no projection of it.
  if (participating && !participating.has(primaryDomain)) return base;

  const selection = select(request, primaryDomain, contracts, manifests);
  if (!selection) return base;
  const { contract, manifest } = selection;

  const roleVisibility = byDomain(contract.crossDomains);
  const withheld: WithheldItem[] = [];
  const sections: ComposedDomainSections[] = [];
  const included = [...byDomain(manifest.include)].sort(
    ([a], [b]) => Number(b === primaryDomain) - Number(a === primaryDomain)
  );

  for (const [domain, requested] of included) {
    const primary = domain === primaryDomain;
    const granted: string[] = [];
    for (const section of requested) {
      let reason: WithheldReason | null = null;
      if (!primary && !listed(roleVisibility.get(domain)?.visibility, section)) {
        reason = "outside_role";
      } else if (!primary && participating && !participating.has(domain)) {
        reason = "not_participating";
      } else if (!listed(visible.get(domain), section)) {
        reason = "not_authorized";
      }
      if (reason) withheld.push({ kind: "section", id: section, domain, reason });
      else granted.push(section);
    }
    if (granted.length > 0) {
      sections.push({ domain, origin: primary ? "primary" : "cross_domain", sections: granted });
    }
  }

  const actions: ComposedAction[] = [];
  for (const id of new Set([...manifest.actions, ...manifest.governedActions])) {
    const { allow, approvalRequired, deny } = contract.capabilities;
    let reason: WithheldReason | null = null;
    if (matches(deny, id)) reason = "denied_for_role";
    else if (!matches(allow, id) && !matches(approvalRequired, id)) reason = "outside_role";
    else if (!matches(authority.effectiveCapabilities, id)) reason = "not_authorized";
    if (reason) {
      withheld.push({ kind: "action", id, reason });
      continue;
    }
    // Approval is only ever added. Any layer that asks for it gets it.
    const needsApproval =
      manifest.governedActions.includes(id) ||
      matches(approvalRequired, id) ||
      matches(authority.approvalRequiredCapabilities, id);
    actions.push({ id, mode: needsApproval ? "approval_required" : "allowed" });
  }

  return {
    ...base,
    status: "composed",
    projectionId: manifest.id,
    role: contract.role,
    sections,
    actions,
    withheld,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Validation
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Check a set of role contracts and manifests against each other. An empty
 * result means the set is sound. Pass `knownDomains` to refuse unknown domains.
 */
export function validateProjectionComposition(
  contracts: readonly RoleProjectionContract[],
  manifests: readonly ComposedProjectionManifest[],
  knownDomains?: readonly string[]
): string[] {
  const errors: string[] = [];
  const known = knownDomains ? new Set(knownDomains.map(domainId)) : null;
  const unknown = (domain: string) => known !== null && !known.has(domainId(domain));
  const byRole = new Map<string, RoleProjectionContract>();

  for (const contract of contracts) {
    const role = token(contract.role);
    if (byRole.has(role)) errors.push(`role ${role}: declared twice`);
    byRole.set(role, contract);
    if (contract.primaryDomains.length === 0) errors.push(`role ${role}: no primary domain`);
    for (const domain of [...contract.primaryDomains, ...Object.keys(contract.crossDomains)]) {
      if (unknown(domain)) errors.push(`role ${role}: unknown domain ${domain}`);
    }
    for (const domain of Object.keys(contract.crossDomains)) {
      if (contract.primaryDomains.map(domainId).includes(domainId(domain))) {
        errors.push(`role ${role}: ${domain} is both primary and cross-domain`);
      }
    }
    const { allow, approvalRequired, deny } = contract.capabilities;
    for (const id of [...allow, ...approvalRequired]) {
      if (deny.includes(id)) errors.push(`role ${role}: ${id} is both permitted and denied`);
    }
  }

  const seen = new Set<string>();
  for (const manifest of manifests) {
    if (seen.has(manifest.id)) errors.push(`projection ${manifest.id}: declared twice`);
    seen.add(manifest.id);
    const primary = domainId(manifest.primaryDomain);
    for (const domain of [manifest.primaryDomain, ...Object.keys(manifest.include)]) {
      if (unknown(domain)) errors.push(`projection ${manifest.id}: unknown domain ${domain}`);
    }
    if (!byDomain(manifest.include).get(primary)?.length) {
      errors.push(`projection ${manifest.id}: includes nothing from its primary domain`);
    }
    if (manifest.roles.length === 0) errors.push(`projection ${manifest.id}: names no role`);
    for (const role of manifest.roles) {
      const contract = byRole.get(token(role));
      if (!contract) {
        errors.push(`projection ${manifest.id}: role ${role} has no contract`);
      } else if (!contract.primaryDomains.map(domainId).includes(primary)) {
        errors.push(`projection ${manifest.id}: ${primary} is not a primary domain of ${role}`);
      }
    }
    for (const id of manifest.actions) {
      if (manifest.governedActions.includes(id)) {
        errors.push(`projection ${manifest.id}: ${id} is listed as both free and governed`);
      }
    }
  }
  return errors;
}
