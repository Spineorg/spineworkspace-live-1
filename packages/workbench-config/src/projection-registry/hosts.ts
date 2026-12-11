import {
  RESERVED_ENTRY_LABELS,
  ENTRY_PROJECTION_LABELS,
  estateProjectionIdForLabel,
} from "../index";
import type { ProjectionId } from "./types";

/**
 * Single-domain strategy (post ADR-2026-09-28-01 rename — the former
 * corporate/product domain pair collapsed to one apex):
 * 1. spineworkspace.com apex + corporate labels — The Company, Platform
 *    Vision & Enterprise Trust
 * 2. *.spineworkspace.com (other labels) — The Product, User Runtime &
 *    Workbenches
 *
 * The apex is corporate, never a projection surface:
 * resolveProjectionFromHost(apex) is null and the subdomain resolver maps
 * the apex to kind "canonical". Reserved runtime labels (auth, console,
 * …) are product, not corporate.
 *
 * Reserved / projection inventories are derived from
 * `@spineworkspace/workbench-config` domain-estate (founder map).
 */

export const SPINEWORKSPACE_CORPORATE_HOSTS = new Set([
  "www",
  "security",
  "developers",
  "status",
  "api",
]);

/** @deprecated Prefer RESERVED_ENTRY_LABELS from workbench-config — kept for importers */
export const SPINEWORKSPACE_RESERVED_HOSTS = new Set(RESERVED_ENTRY_LABELS);

export const ALL_RESERVED_HOSTS = new Set([
  ...SPINEWORKSPACE_CORPORATE_HOSTS,
  ...RESERVED_ENTRY_LABELS,
]);

export function isReservedHost(subdomain: string): boolean {
  return ALL_RESERVED_HOSTS.has(subdomain);
}

function hostParts(hostname: string): string[] {
  return hostname.split(":")[0].split(".");
}

const PRODUCT_APEX = "spineworkspace.com";

export function isCorporateHost(hostname: string): boolean {
  const clean = hostname.split(":")[0].toLowerCase();
  if (clean === PRODUCT_APEX) return true;
  if (!clean.endsWith(`.${PRODUCT_APEX}`)) return false;
  const first = clean.slice(0, -PRODUCT_APEX.length - 1).split(".")[0];
  return SPINEWORKSPACE_CORPORATE_HOSTS.has(first);
}

export function isProductHost(hostname: string): boolean {
  const clean = hostname.split(":")[0].toLowerCase();
  if (clean === PRODUCT_APEX) return false;
  if (!clean.endsWith(`.${PRODUCT_APEX}`)) return false;
  return !isCorporateHost(clean);
}

/**
 * Canonical subdomain → projectionId routing (subdomain = projectionId).
 * Built from domain-estate so web host map cannot drift from entry-hosts.
 */
export const HOST_TO_PROJECTION: Record<string, ProjectionId> = Object.fromEntries(
  ENTRY_PROJECTION_LABELS.map((label) => {
    const id = estateProjectionIdForLabel(label);
    return [label, (id ?? label) as ProjectionId];
  })
) as Record<string, ProjectionId>;

export function resolveProjectionFromHost(hostname: string): ProjectionId | null {
  const parts = hostParts(hostname);
  if (parts.length <= 2) return null;

  const subdomain = parts[0]?.toLowerCase();
  if (!subdomain || subdomain === "localhost") return null;
  if (isReservedHost(subdomain)) return null;

  return (HOST_TO_PROJECTION[subdomain] as ProjectionId) ?? null;
}

/** Returns the subdomain when the host looks like a workspace URL but is not registered. */
export function getUnknownWorkspaceSubdomain(hostname: string): string | null {
  const parts = hostParts(hostname);
  if (parts.length <= 2) return null;

  const subdomain = parts[0]?.toLowerCase();
  if (!subdomain || subdomain === "localhost") return null;
  if (isReservedHost(subdomain)) return null;
  if (HOST_TO_PROJECTION[subdomain]) return null;

  return subdomain;
}
