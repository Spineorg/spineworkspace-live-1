/**
 * Domain resolution = projection REQUEST (product topology, 2026-10-06).
 *
 * `<host>.spineworkspace.com` (or an explicit header/param for tests and the
 * web BFF) only *requests* a projection. It never grants authority: One
 * Access membership/role decides which domains a principal may project into.
 * Internal-company hosts never resolve for customer tenants. An unauthorized
 * or unknown domain is denied without leaking any domain context.
 *
 * Canonical map: `DOMAIN_MAP` in `domain-estate.ts`.
 *
 * Projection key = tenant × user × workspace × role × department × domain ×
 * industry × connections × policy × active Work.
 */

import {
  DOMAIN_MAP,
  domainMapEntry,
  estateProjectionIdForLabel,
  estateReservedLabels,
  type DomainMapClass,
} from "./domain-estate";

/** Explicit domain request header (tests, web BFF forwarding the host hint). */
export const DOMAIN_REQUEST_HEADER = "x-spine-domain";
/** Domain class annotation set by the web proxy (informational, never authority). */
export const DOMAIN_CLASS_HEADER = "x-spine-domain-class";
/** Explicit domain request query parameter. */
export const DOMAIN_REQUEST_PARAM = "domain";

export type DomainClass = DomainMapClass;

/** Domain classes, derived from the canonical DOMAIN_MAP. */
export const DOMAIN_CLASSES: Readonly<Record<DomainClass, readonly string[]>> = {
  work: DOMAIN_MAP.filter((e) => e.class === "work").map((e) => e.host),
  common: DOMAIN_MAP.filter((e) => e.class === "common").map((e) => e.host),
  internal: DOMAIN_MAP.filter((e) => e.class === "internal").map((e) => e.host),
};

const INTERNAL_PROJECTIONS = new Set(
  DOMAIN_MAP.filter((e) => e.audience === "internal-company" && e.projectionId).map((e) => e.projectionId as string)
);
/** Infrastructure / corporate labels (app, api, gateway, www, …) — known, but request no domain. */
const INFRASTRUCTURE_LABELS = new Set([
  ...estateReservedLabels().filter((label) => !domainMapEntry(label)),
  "staging",
  "dev",
]);

export function normalizeDomainToken(value: string): string {
  return value.trim().toLowerCase().replaceAll("_", "-");
}

export function domainClassOf(label: string | null | undefined): DomainClass | null {
  if (!label) return null;
  const normalized = normalizeDomainToken(label);
  const entry = domainMapEntry(normalized);
  if (entry) return entry.class;
  if (INTERNAL_PROJECTIONS.has(normalized)) return "internal";
  // Other estate Work projections and aliases (founder, revops, cs, hr, …) are Work too.
  return estateProjectionIdForLabel(normalized) ? "work" : null;
}

export type DomainRequestSource = "param" | "header" | "host" | "none";

export interface RequestedDomain {
  /** Canonical domain requested, or null when no domain was requested. */
  domain: string | null;
  /** The label as supplied (normalized), for diagnostics only. */
  label: string | null;
  source: DomainRequestSource;
  domainClass: DomainClass | null;
  /** True when the label is in the domain map or the estate. */
  known: boolean;
  /** Internal-company only: never resolves for customer tenants. */
  internalOnly: boolean;
}

export interface DomainRequestInput {
  host?: string | null;
  header?: string | null;
  param?: string | null;
}

const NONE: RequestedDomain = {
  domain: null,
  label: null,
  source: "none",
  domainClass: null,
  known: false,
  internalOnly: false,
};
const LABEL_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/;

/**
 * First DNS label of a `*.spineworkspace.com` host (incl. the test lane
 * `<label>.test.spineworkspace.com` and the tenant form `acme--<label>`).
 */
export function domainLabelFromHost(host: string | null | undefined): string | null {
  if (!host) return null;
  const hostname = host.trim().toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
  const match = /^([a-z0-9-]+)\.(?:test\.)?spineworkspace\.(?:com|ai|io)$/.exec(hostname);
  if (!match) return null;
  const label = match[1];
  const separator = label.lastIndexOf("--");
  return separator > 0 ? label.slice(separator + 2) : label;
}

function classify(label: string, source: Exclude<DomainRequestSource, "none">): RequestedDomain {
  const entry = domainMapEntry(label);
  if (entry) {
    const internalOnly = entry.audience === "internal-company";
    if (entry.class === "common" && source === "host") {
      // Common product surfaces request no Work domain.
      return { ...NONE, label, source, domainClass: "common", known: true };
    }
    return {
      domain: entry.projectionId ?? entry.host,
      label,
      source,
      domainClass: entry.class,
      known: true,
      internalOnly,
    };
  }
  const canonical = estateProjectionIdForLabel(label);
  if (canonical) {
    return {
      domain: canonical,
      label,
      source,
      domainClass: INTERNAL_PROJECTIONS.has(canonical) ? "internal" : "work",
      known: true,
      internalOnly: INTERNAL_PROJECTIONS.has(canonical),
    };
  }
  if (source === "host" && INFRASTRUCTURE_LABELS.has(label)) {
    return { ...NONE, label, source, known: true };
  }
  // Unknown: still a request, so it is denied (existence is never revealed).
  return { domain: label, label, source, domainClass: null, known: false, internalOnly: false };
}

/**
 * Resolve the requested domain. Precedence: explicit param > explicit header >
 * host. Common product-surface and infrastructure hosts (auth, app, gateway,
 * www, …) request no Work domain; unknown spineworkspace hosts are requests
 * for an unknown domain (denied).
 */
export function resolveRequestedDomain(input: DomainRequestInput): RequestedDomain {
  for (const [value, source] of [
    [input.param, "param"],
    [input.header, "header"],
  ] as const) {
    if (!value || !value.trim()) continue;
    const label = normalizeDomainToken(value);
    if (!LABEL_PATTERN.test(label)) {
      const clipped = label.slice(0, 64);
      return { domain: clipped, label: clipped, source, domainClass: null, known: false, internalOnly: false };
    }
    return classify(label, source);
  }
  const label = domainLabelFromHost(input.host);
  if (!label) return NONE;
  return classify(label, "host");
}

/** Canonical, de-duplicated domain ids for a list of One Access department grants. */
export function canonicalDomainIds(departmentIds: readonly string[]): string[] {
  const out: string[] = [];
  for (const id of departmentIds) {
    const normalized = normalizeDomainToken(id);
    const canonical = estateProjectionIdForLabel(normalized) ?? normalized;
    if (!out.includes(canonical)) out.push(canonical);
  }
  return out;
}
