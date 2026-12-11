/**
 * Freshsales Connector Adapter
 *
 * Maps Freshsales data → Spine canonical entities (Contact, Account, Opportunity)
 *
 * Merge Field Mapping:
 * - Contact: name, email, phone, owner, last_activity_date, engagement_level
 * - Account: name, industry, revenue, employee_count, health_score
 * - Opportunity: name, stage, value, probability, owner, created_date, close_date
 */

import axios, { AxiosInstance } from "axios";
import { SpineEmitter } from "../spine-emitter";

export interface FreshsalesConfig {
  apiKey: string;
  accountUrl: string; // e.g., "api.freshsales.io"
  tenantId: string;
}

export interface FreshsalesContact {
  id: string;
  first_name: string;
  last_name: string;
  email: string;
  phone: string;
  mobile_number: string;
  account_id: string;
  owner_id: string;
  updated_at: string;
  last_activity_at: string;
}

export interface FreshsalesAccount {
  id: string;
  name: string;
  domain: string;
  industry: string;
  number_of_employees: number;
  annual_revenue: number;
  updated_at: string;
  owner_id: string;
}

export interface FreshsalesDeal {
  id: string;
  name: string;
  amount: number;
  currency: string;
  stage: string;
  probability: number;
  expected_close: string;
  account_id: string;
  owner_id: string;
  created_at: string;
  updated_at: string;
}

/**
 * Freshsales Connector Adapter
 * Fetches and transforms Freshsales data to Spine canonical form
 */
export class FreshsalesConnector {
  private client: AxiosInstance;
  private emitter: SpineEmitter;
  private config: FreshsalesConfig;

  constructor(config: FreshsalesConfig, spineUrl?: string) {
    this.config = config;
    this.client = axios.create({
      baseURL: `https://${config.accountUrl}`,
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
      },
    });
    this.emitter = new SpineEmitter(spineUrl);
  }

  /**
   * Sync all contacts from Freshsales
   * Maps to Spine Contact entities with merge fields
   */
  async syncContacts(): Promise<number> {
    let page = 1;
    let totalSynced = 0;

    try {
      while (true) {
        const response = await this.client.get("/crm/sales/contacts", {
          params: {
            page,
            per_page: 100,
            sort_by: "updated_at",
            sort_order: "desc",
          },
        });

        const contacts: FreshsalesContact[] = response.data.contacts || [];

        if (contacts.length === 0) break;

        for (const contact of contacts) {
          await this.emitContact(contact);
          totalSynced++;
        }

        if (contacts.length < 100) break;
        page++;
      }

      console.log(`[Freshsales] Synced ${totalSynced} contacts`);
      return totalSynced;
    } catch (error) {
      console.error("[Freshsales] Contact sync failed:", error);
      throw error;
    }
  }

  /**
   * Sync all accounts from Freshsales
   * Maps to Spine Account entities with merge fields
   */
  async syncAccounts(): Promise<number> {
    let page = 1;
    let totalSynced = 0;

    try {
      while (true) {
        const response = await this.client.get("/crm/sales/accounts", {
          params: {
            page,
            per_page: 100,
            sort_by: "updated_at",
            sort_order: "desc",
          },
        });

        const accounts: FreshsalesAccount[] = response.data.accounts || [];

        if (accounts.length === 0) break;

        for (const account of accounts) {
          await this.emitAccount(account);
          totalSynced++;
        }

        if (accounts.length < 100) break;
        page++;
      }

      console.log(`[Freshsales] Synced ${totalSynced} accounts`);
      return totalSynced;
    } catch (error) {
      console.error("[Freshsales] Account sync failed:", error);
      throw error;
    }
  }

  /**
   * Sync all deals from Freshsales
   * Maps to Spine Opportunity entities with merge fields
   */
  async syncDeals(): Promise<number> {
    let page = 1;
    let totalSynced = 0;

    try {
      while (true) {
        const response = await this.client.get("/crm/sales/deals", {
          params: {
            page,
            per_page: 100,
            sort_by: "updated_at",
            sort_order: "desc",
          },
        });

        const deals: FreshsalesDeal[] = response.data.deals || [];

        if (deals.length === 0) break;

        for (const deal of deals) {
          await this.emitDeal(deal);
          totalSynced++;
        }

        if (deals.length < 100) break;
        page++;
      }

      console.log(`[Freshsales] Synced ${totalSynced} deals`);
      return totalSynced;
    } catch (error) {
      console.error("[Freshsales] Deal sync failed:", error);
      throw error;
    }
  }

  /**
   * Emit contact as Spine Contact entity
   */
  private async emitContact(contact: FreshsalesContact): Promise<void> {
    const mergeFields = {
      name: `${contact.first_name} ${contact.last_name}`.trim(),
      email: contact.email,
      phone: contact.phone || contact.mobile_number,
      owner_id: contact.owner_id,
      last_activity_date: contact.last_activity_at,
      engagement_level: this.calculateEngagementLevel(contact.last_activity_at),
    };

    await this.emitter.emit(
      this.config.tenantId,
      "freshsales",
      "contact.synced",
      {
        id: contact.id,
        entity_type: "contact",
        source: "freshsales",
        source_id: contact.id,
        name: mergeFields.name,
        email: mergeFields.email,
        merge_fields: mergeFields,
        account_id: contact.account_id,
        updated_at: contact.updated_at,
      },
      { idempotency_key: `contact-${contact.id}` }
    );
  }

  /**
   * Emit account as Spine Account entity
   */
  private async emitAccount(account: FreshsalesAccount): Promise<void> {
    const mergeFields = {
      name: account.name,
      industry: account.industry,
      revenue: account.annual_revenue,
      employee_count: account.number_of_employees,
      health_score: this.calculateAccountHealth(account),
      owner_id: account.owner_id,
    };

    await this.emitter.emit(
      this.config.tenantId,
      "freshsales",
      "account.synced",
      {
        id: account.id,
        entity_type: "account",
        source: "freshsales",
        source_id: account.id,
        name: mergeFields.name,
        merge_fields: mergeFields,
        updated_at: account.updated_at,
      },
      { idempotency_key: `account-${account.id}` }
    );
  }

  /**
   * Emit deal as Spine Opportunity entity
   */
  private async emitDeal(deal: FreshsalesDeal): Promise<void> {
    const mergeFields = {
      name: deal.name,
      stage: deal.stage,
      value: deal.amount,
      currency: deal.currency,
      probability: deal.probability,
      owner_id: deal.owner_id,
      created_date: deal.created_at,
      close_date: deal.expected_close,
      age_days: this.calculateAgeDays(deal.created_at),
    };

    await this.emitter.emit(
      this.config.tenantId,
      "freshsales",
      "opportunity.synced",
      {
        id: deal.id,
        entity_type: "opportunity",
        source: "freshsales",
        source_id: deal.id,
        name: mergeFields.name,
        merge_fields: mergeFields,
        account_id: deal.account_id,
        created_at: deal.created_at,
        updated_at: deal.updated_at,
      },
      { idempotency_key: `opportunity-${deal.id}` }
    );
  }

  /**
   * Calculate engagement level based on last activity
   * 0-30 days: high, 30-90 days: medium, 90+ days: low
   */
  private calculateEngagementLevel(lastActivityAt: string): string {
    if (!lastActivityAt) return "unknown";

    const days = Math.floor(
      (Date.now() - new Date(lastActivityAt).getTime()) / (1000 * 60 * 60 * 24)
    );

    if (days <= 30) return "high";
    if (days <= 90) return "medium";
    return "low";
  }

  /**
   * Calculate account health score based on activity + engagement
   * Returns 0-1 score
   */
  private calculateAccountHealth(account: FreshsalesAccount): number {
    // Base score from employee count (more employees = more potential)
    let score = Math.min(account.number_of_employees / 1000, 1);

    // Boost for known revenue
    if (account.annual_revenue > 0) {
      score = Math.min(score + 0.2, 1);
    }

    return Math.round(score * 100) / 100;
  }

  /**
   * Calculate age of deal in days
   */
  private calculateAgeDays(createdAt: string): number {
    return Math.floor((Date.now() - new Date(createdAt).getTime()) / (1000 * 60 * 60 * 24));
  }

  /**
   * Run full sync (contacts, accounts, deals)
   */
  async runFullSync(): Promise<{
    contacts: number;
    accounts: number;
    opportunities: number;
  }> {
    console.log("[Freshsales] Starting full sync...");

    const [contacts, accounts, opportunities] = await Promise.all([
      this.syncContacts(),
      this.syncAccounts(),
      this.syncDeals(),
    ]);

    console.log(
      `[Freshsales] Sync complete: ${contacts} contacts, ${accounts} accounts, ${opportunities} opportunities`
    );

    return { contacts, accounts, opportunities };
  }
}

/**
 * Factory function to create and configure Freshsales connector
 */
export function createFreshsalesConnector(
  apiKey: string,
  accountUrl: string,
  tenantId: string,
  spineUrl?: string
): FreshsalesConnector {
  return new FreshsalesConnector({ apiKey, accountUrl, tenantId }, spineUrl);
}
