import { DOMAIN_APPS, type DomainApp, type DomainAppId } from "./domain-apps";

/**
 * One identity for each of the 13 business domains (founder, 2026-12-02; ADR-2026-12-02-03 decision 6).
 *
 * `DOMAIN_APPS` stays the registry. This table gives every domain app its stable code (D01–D13), the
 * founder's readable slug (Marketing route `/solutions/<slug>`), and the Spine Marketplace Workbench pack slug
 * (`wb-<pack>` in NirmalPrinceJ/spine-marketplace). Solution entries such as `account-success` and
 * `technical-account-success` are sub-products a domain app owns (`DomainApp.entries`), not separate domains.
 */
export type DomainCode = `D${"01" | "02" | "03" | "04" | "05" | "06" | "07" | "08" | "09" | "10" | "11" | "12" | "13"}`;

export interface DomainIdentity {
  readonly code: DomainCode;
  readonly slug: string;
  /** The Marketplace Workbench pack (`wb-<pack>`), or null where the Marketplace has none yet. */
  readonly marketplacePack: string | null;
}

export const DOMAIN_IDENTITIES: Readonly<Record<DomainAppId, DomainIdentity>> = {
  executive: { code: "D01", slug: "executive-strategy", marketplacePack: "founder" },
  sales: { code: "D02", slug: "sales", marketplacePack: "sales" },
  "revenue-operations": { code: "D03", slug: "revenue-operations", marketplacePack: "revops" },
  "customer-success": { code: "D04", slug: "account-success", marketplacePack: "account-success" },
  "customer-support": { code: "D05", slug: "customer-support", marketplacePack: "service" },
  marketing: { code: "D06", slug: "marketing", marketplacePack: "marketing" },
  finance: { code: "D07", slug: "finance", marketplacePack: "finance" },
  operations: { code: "D08", slug: "business-operations", marketplacePack: "operations" },
  product: { code: "D09", slug: "product-adoption", marketplacePack: "product" },
  engineering: { code: "D10", slug: "engineering", marketplacePack: "engineering" },
  people: { code: "D11", slug: "people-talent", marketplacePack: "humanresources" },
  legal: { code: "D12", slug: "legal-compliance", marketplacePack: "legal" },
  "platform-administration": { code: "D13", slug: "platform-administration", marketplacePack: null },
};

export function domainIdentity(id: DomainAppId): DomainIdentity {
  return DOMAIN_IDENTITIES[id];
}

/**
 * Resolves any domain reference used across the estate to its domain app: the app id, the D-code, the founder
 * slug, a Marketplace pack slug (with or without `wb-`), or a solution entry the app owns. Null when unknown.
 */
export function resolveDomainApp(reference: string): DomainApp | null {
  const ref = reference.trim();
  const lower = ref.toLowerCase();
  const pack = lower.startsWith("wb-") ? lower.slice(3) : lower;
  for (const app of DOMAIN_APPS) {
    const identity = DOMAIN_IDENTITIES[app.id];
    if (
      app.id === lower ||
      identity.code === ref.toUpperCase() ||
      identity.slug === lower ||
      (identity.marketplacePack !== null && identity.marketplacePack === pack) ||
      app.entries.includes(lower)
    ) {
      return app;
    }
  }
  return null;
}
