/**
 * Spine Entity — Contact.
 *
 * Business context: CRM contact entity.
 * Normalized from HubSpot, Salesforce, Gmail, or manual input.
 */

export type ContactRoleType = "champion" | "decision_maker" | "influencer" | "user" | "unknown";

export interface Contact {
  /** Canonical ID (UUID). */
  id: string;
  /** External ID from source system. */
  external_id: string;
  /** Source system (hubspot, salesforce, gmail, manual). */
  source: string;
  /** Primary email address. */
  email: string;
  /** First name. */
  first_name?: string;
  /** Last name. */
  last_name?: string;
  /** Full name. */
  full_name?: string;
  /** Phone number. */
  phone?: string;
  /** Job title. */
  title?: string;
  /** Department. */
  department?: string;
  /** Role type in buying committee. */
  role_type?: ContactRoleType;
  /** Associated account ID. */
  account_id?: string;
  /** Owner user ID. */
  owner_id?: string;
  /** Engagement score (0-100). */
  engagement_score?: number;
  /** Classification tags. */
  tags: string[];
  /** Tenant this contact belongs to. */
  tenant_id: string;
  /** Timestamp of creation. */
  created_at: string;
  /** Timestamp of last update. */
  updated_at: string;
}

export function createContact(
  overrides: Partial<Contact> & {
    id: string;
    external_id: string;
    source: string;
    email: string;
    tenant_id: string;
  }
): Contact {
  const now = new Date().toISOString();
  return {
    tags: [],
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}
