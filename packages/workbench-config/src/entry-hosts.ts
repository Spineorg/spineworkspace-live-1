/**
 * Entry hostname grammar — the single shared parser for browser entry hosts.
 *
 * A hostname MAY request a projection. It MUST NEVER establish tenant identity,
 * user identity, role, department authorization, or workspace authority.
 *
 * Both `apps/web` (proxy) and `services/gateway` (CORS) parse entry hostnames
 * through this module so the two surfaces cannot drift apart.
 */

import type { ProjectionId } from "./types";
import {
  estateProjectionIdForLabel,
  estateProjectionLabels,
  estateReservedLabels,
} from "./domain-estate";

/** Primary product domain. */
export const ENTRY_ROOT_DOMAIN = "spineworkspace.com";

/** Company presence domain — not a product entry surface. */
export const LEGACY_ENTRY_ROOT_DOMAIN = "spineworkspace.com";

export const ENTRY_ROOT_DOMAINS = [ENTRY_ROOT_DOMAIN, LEGACY_ENTRY_ROOT_DOMAIN] as const;

/**
 * Test-lane environment segment: `<label>.test.spineworkspace.com` is the test
 * twin of `<label>.spineworkspace.com`. It is the ONLY permitted deep host and
 * carries `lane: "test"` so consumers (Gateway CORS) can refuse it outside the
 * test lane.
 */
export const ENTRY_TEST_LANE_LABEL = "test";

export type EntryLane = "prod" | "test";

/**
 * Canonical projection labels permitted as a first-level entry hostname.
 *
 * Derived from `domain-estate.ts` (founder multi-subdomain inventory).
 * Kept in lockstep with `apps/web/lib/projection-registry/hosts.ts` by
 * `scripts/inventory/audit-domain-estate.mjs` + host tests.
 */
export const ENTRY_PROJECTION_LABELS = estateProjectionLabels() as readonly string[];

const projectionLabels: ReadonlySet<string> = new Set(ENTRY_PROJECTION_LABELS);

/**
 * Reserved system labels. These resolve to the canonical surface and never
 * carry a projection hint. Includes common-control + internal + corporate
 * estate classes, plus deploy/env labels.
 */
export const RESERVED_ENTRY_LABELS = [
  ...estateReservedLabels(),
  "staging",
  "dev",
  "localhost",
] as const;

const reservedLabels: ReadonlySet<string> = new Set(RESERVED_ENTRY_LABELS);

const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** Separator for the flat `{tenant}--{projection}` entry form. */
const TENANT_SEPARATOR = "--";

export type EntryHostKind =
  | "canonical"
  | "projection"
  | "tenant-projection"
  | "preview"
  | "invalid";

export interface EntryHost {
  kind: EntryHostKind;
  /** Normalized hostname, or null when the input could not be parsed at all. */
  hostname: string | null;
  /** Non-authoritative projection request. Never an authorization decision. */
  projectionHint: ProjectionId | null;
  /** Non-authoritative tenant slug request. Never a tenant identity. */
  tenantSlugHint: string | null;
  /** Deploy lane implied by the host (`<label>.test.<root>` → "test"). */
  lane: EntryLane;
}

function entryHost(
  kind: EntryHostKind,
  hostname: string | null,
  projectionHint: ProjectionId | null = null,
  tenantSlugHint: string | null = null,
  lane: EntryLane = "prod"
): EntryHost {
  return { kind, hostname, projectionHint, tenantSlugHint, lane };
}

/**
 * Normalize a `Host`/`Origin` hostname. Rejects anything that is not a plain
 * hostname with an optional numeric port.
 */
export function normalizeEntryHostname(input: string): string | null {
  let hostname = input.trim().toLowerCase();
  if (!hostname || /[\s/@\\]/.test(hostname) || hostname.includes("://")) return null;

  const colon = hostname.lastIndexOf(":");
  if (colon >= 0) {
    if (hostname.indexOf(":") !== colon) return null;
    const port = hostname.slice(colon + 1);
    if (!/^\d+$/.test(port)) return null;
    const numericPort = Number(port);
    if (numericPort < 1 || numericPort > 65_535) return null;
    hostname = hostname.slice(0, colon);
  }

  if (hostname.endsWith(".")) hostname = hostname.slice(0, -1);
  if (!hostname || hostname.length > 253) return null;
  return hostname;
}

function isPreviewHostname(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "[::1]" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local")
  );
}

/**
 * Resolve a DNS label to the canonical projection id (aliases normalize).
 * `businessops` → `operations`, `cs` → `account-success`, etc.
 */
function projectionHintForLabel(label: string): ProjectionId | null {
  return estateProjectionIdForLabel(label);
}

/** True when a label may be used as a non-authoritative tenant slug hint. */
export function isValidTenantSlugHint(value: string): boolean {
  return (
    value.length <= 63 &&
    DNS_LABEL.test(value) &&
    !value.includes(TENANT_SEPARATOR) &&
    !reservedLabels.has(value) &&
    !projectionLabels.has(value)
  );
}

/**
 * Parse a browser entry hostname into a non-authoritative landing hint.
 *
 * Recognized shapes:
 *   spineworkspace.com                    → canonical
 *   app.spineworkspace.com                → canonical (reserved label)
 *   sales.spineworkspace.com              → projection
 *   acme--sales.spineworkspace.com        → tenant-projection
 *   sales.test.spineworkspace.com         → projection (lane "test")
 *   localhost:3000                        → preview
 *   sales.acme.spineworkspace.com         → invalid (deep host)
 *   sales.evil.example                  → invalid (foreign root)
 */
export function parseEntryHostname(input: string): EntryHost {
  const hostname = normalizeEntryHostname(input);
  if (!hostname) return entryHost("invalid", null);

  if (isPreviewHostname(hostname)) return entryHost("preview", hostname);

  const root = ENTRY_ROOT_DOMAINS.find(
    (candidate) => hostname === candidate || hostname.endsWith(`.${candidate}`)
  );
  if (!root) return entryHost("invalid", hostname);
  if (hostname === root) return entryHost("canonical", hostname);

  // Exactly one application label may precede the root domain — or the
  // test-lane segment (`<label>.test.<root>`), which is the only deep host.
  let label = hostname.slice(0, -(root.length + 1));
  let lane: EntryLane = "prod";
  const laneSuffix = `.${ENTRY_TEST_LANE_LABEL}`;
  if (label.endsWith(laneSuffix)) {
    label = label.slice(0, -laneSuffix.length);
    lane = "test";
  }
  if (!label || label.includes(".") || !DNS_LABEL.test(label)) {
    return entryHost("invalid", hostname);
  }

  if (reservedLabels.has(label)) return entryHost("canonical", hostname, null, null, lane);

  const direct = projectionHintForLabel(label);
  if (direct) return entryHost("projection", hostname, direct, null, lane);

  const separator = label.lastIndexOf(TENANT_SEPARATOR);
  if (separator <= 0) return entryHost("invalid", hostname);

  const tenantSlug = label.slice(0, separator);
  const projection = projectionHintForLabel(
    label.slice(separator + TENANT_SEPARATOR.length)
  );
  if (!projection || !isValidTenantSlugHint(tenantSlug)) {
    return entryHost("invalid", hostname);
  }

  return entryHost("tenant-projection", hostname, projection, tenantSlug, lane);
}

/**
 * True when the hostname is a syntactically valid Workbench projection entry
 * host. Used by the Gateway to admit dynamic departmental CORS origins.
 *
 * Syntactic validity only — it grants no authority. Test-lane hosts
 * (`<label>.test.<root>`) are admitted only when `allowTestLane` is set.
 */
export function isProjectionEntryHostname(
  hostname: string,
  options: { allowTestLane?: boolean } = {}
): boolean {
  const entry = parseEntryHostname(hostname);
  if (entry.lane === "test" && !options.allowTestLane) return false;
  return entry.kind === "projection" || entry.kind === "tenant-projection";
}
