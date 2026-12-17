/**
 * Spine Entity — Account.
 *
 * Business context: CRM account entity.
 * Normalized from HubSpot, Salesforce, or manual input.
 */

export type AccountStatus = "prospect" | "active" | "churned" | "paused";
export type AccountSize = "startup" | "smb" | "mid-market" | "enterprise";

export interface Account {
  /** Canonical ID (UUID). */
  id: string;
  /** External ID from source system. */
  external_id: string;
  /** Source system (hubspot, salesforce, manual). */
  source: string;
  /** Human-readable name. */
  name: string;
  /** Company domain. */
  domain?: string;
  /** Industry vertical. */
  industry?: string;
  /** Company size tier. */
  size?: AccountSize;
  /** Monthly recurring revenue. */
  mrr?: number;
  /** Annual recurring revenue. */
  arr?: number;
  /** Currency code (ISO 4217). */
  currency: string;
  /** Current status. */
  status: AccountStatus;
  /** Health score (0-100). */
  health_score?: number;
  /** Classification tags. */
  tags: string[];
  /** Custom fields from source. */
  custom_fields: Record<string, unknown>;
  /** Tenant this account belongs to. */
  tenant_id: string;
  /** Timestamp of creation. */
  created_at: string;
  /** Timestamp of last update. */
  updated_at: string;
}

export function createAccount(
  overrides: Partial<Account> & {
    id: string;
    external_id: string;
    source: string;
    name: string;
    tenant_id: string;
  }
): Account {
  const now = new Date().toISOString();
  return {
    currency: "USD",
    status: "prospect",
    tags: [],
    custom_fields: {},
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}
