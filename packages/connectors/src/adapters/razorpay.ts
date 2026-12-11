/**
 * Razorpay Connector Adapter
 *
 * Maps Razorpay data → Spine canonical entities (Account, Invoice, Subscription)
 *
 * Merge Field Mapping:
 * - Account (Customer): name, email, contact_info, gstin, notes
 * - Invoice: amount, currency, status, issued_date, due_date, paid_date
 * - Subscription: plan_id, status, customer_id, start_date, end_date, mrr
 */

import axios, { AxiosInstance } from "axios";
import { SpineEmitter } from "../spine-emitter";

export interface RazorpayConfig {
  keyId: string;
  keySecret: string;
  tenantId: string;
}

export interface RazorpayCustomer {
  id: string;
  email: string;
  contact: string;
  name: string;
  gstin: string;
  notes: Record<string, string>;
  created_at: number;
}

export interface RazorpayInvoice {
  id: string;
  customer_id: string;
  amount: number;
  currency: string;
  status: string;
  issued_at: number;
  due_date: number;
  paid_at: number;
  expire_by: number;
  created_at: number;
  description: string;
}

export interface RazorpaySubscription {
  id: string;
  customer_id: string;
  plan_id: string;
  customer_notify: number;
  quantity: number;
  total_count: number;
  paid_count: number;
  status: string;
  current_start: number;
  current_end: number;
  ended_at: number;
  created_at: number;
}

export interface RazorpayPlan {
  id: string;
  period: string;
  interval: number;
  price: number;
  currency: string;
  notes: Record<string, string>;
  created_at: number;
}

/**
 * Razorpay Connector Adapter
 * Fetches and transforms Razorpay data to Spine canonical form
 */
export class RazorpayConnector {
  private client: AxiosInstance;
  private emitter: SpineEmitter;
  private config: RazorpayConfig;

  constructor(config: RazorpayConfig, spineUrl?: string) {
    this.config = config;
    this.client = axios.create({
      baseURL: "https://api.razorpay.com/v1",
      auth: {
        username: config.keyId,
        password: config.keySecret,
      },
      headers: {
        "Content-Type": "application/json",
      },
    });
    this.emitter = new SpineEmitter(spineUrl);
  }

  /**
   * Sync all customers from Razorpay
   * Maps to Spine Account entities with merge fields
   */
  async syncCustomers(): Promise<number> {
    let totalSynced = 0;
    let skip = 0;
    const limit = 100;

    try {
      while (true) {
        const response = await this.client.get("/customers", {
          params: {
            skip,
            count: limit,
          },
        });

        const customers: RazorpayCustomer[] = response.data.items || [];

        if (customers.length === 0) break;

        for (const customer of customers) {
          await this.emitCustomer(customer);
          totalSynced++;
        }

        if (customers.length < limit) break;
        skip += limit;
      }

      console.log(`[Razorpay] Synced ${totalSynced} customers`);
      return totalSynced;
    } catch (error) {
      console.error("[Razorpay] Customer sync failed:", error);
      throw error;
    }
  }

  /**
   * Sync all invoices from Razorpay
   * Maps to Spine Invoice entities with merge fields
   */
  async syncInvoices(): Promise<number> {
    let totalSynced = 0;
    let skip = 0;
    const limit = 100;

    try {
      while (true) {
        const response = await this.client.get("/invoices", {
          params: {
            skip,
            count: limit,
            type: "invoice",
          },
        });

        const invoices: RazorpayInvoice[] = response.data.items || [];

        if (invoices.length === 0) break;

        for (const invoice of invoices) {
          await this.emitInvoice(invoice);
          totalSynced++;
        }

        if (invoices.length < limit) break;
        skip += limit;
      }

      console.log(`[Razorpay] Synced ${totalSynced} invoices`);
      return totalSynced;
    } catch (error) {
      console.error("[Razorpay] Invoice sync failed:", error);
      throw error;
    }
  }

  /**
   * Sync all subscriptions from Razorpay
   * Maps to Spine Subscription entities with merge fields
   */
  async syncSubscriptions(): Promise<number> {
    let totalSynced = 0;
    let skip = 0;
    const limit = 100;

    try {
      while (true) {
        const response = await this.client.get("/subscriptions", {
          params: {
            skip,
            count: limit,
          },
        });

        const subscriptions: RazorpaySubscription[] = response.data.items || [];

        if (subscriptions.length === 0) break;

        for (const subscription of subscriptions) {
          await this.emitSubscription(subscription);
          totalSynced++;
        }

        if (subscriptions.length < limit) break;
        skip += limit;
      }

      console.log(`[Razorpay] Synced ${totalSynced} subscriptions`);
      return totalSynced;
    } catch (error) {
      console.error("[Razorpay] Subscription sync failed:", error);
      throw error;
    }
  }

  /**
   * Emit customer as Spine Account entity
   */
  private async emitCustomer(customer: RazorpayCustomer): Promise<void> {
    const mergeFields = {
      name: customer.name,
      email: customer.email,
      contact: customer.contact,
      gstin: customer.gstin,
      notes: customer.notes,
    };

    await this.emitter.emit(
      this.config.tenantId,
      "razorpay",
      "account.synced",
      {
        id: customer.id,
        entity_type: "account",
        source: "razorpay",
        source_id: customer.id,
        name: mergeFields.name,
        merge_fields: mergeFields,
        created_at: new Date(customer.created_at * 1000).toISOString(),
      },
      { idempotency_key: `account-razorpay-${customer.id}` }
    );
  }

  /**
   * Emit invoice as Spine Invoice entity
   */
  private async emitInvoice(invoice: RazorpayInvoice): Promise<void> {
    const mergeFields = {
      amount: invoice.amount,
      currency: invoice.currency,
      status: invoice.status, // issued, paid, expired, cancelled
      payment_status: this.mapInvoicePaymentStatus(invoice),
      issued_date: new Date(invoice.issued_at * 1000).toISOString(),
      due_date: new Date(invoice.due_date * 1000).toISOString(),
      paid_date: invoice.paid_at ? new Date(invoice.paid_at * 1000).toISOString() : null,
      days_overdue: this.calculateDaysOverdue(invoice),
      description: invoice.description,
    };

    await this.emitter.emit(
      this.config.tenantId,
      "razorpay",
      "invoice.synced",
      {
        id: invoice.id,
        entity_type: "invoice",
        source: "razorpay",
        source_id: invoice.id,
        name: `Invoice ${invoice.id}`,
        merge_fields: mergeFields,
        customer_id: invoice.customer_id,
        created_at: new Date(invoice.created_at * 1000).toISOString(),
      },
      { idempotency_key: `invoice-razorpay-${invoice.id}` }
    );
  }

  /**
   * Emit subscription as Spine Subscription entity
   */
  private async emitSubscription(sub: RazorpaySubscription): Promise<void> {
    const mergeFields = {
      plan_id: sub.plan_id,
      status: sub.status, // active, paused, ended, halted, requires_payment_method
      customer_id: sub.customer_id,
      start_date: new Date(sub.current_start * 1000).toISOString(),
      end_date: sub.current_end ? new Date(sub.current_end * 1000).toISOString() : null,
      paid_count: sub.paid_count,
      total_count: sub.total_count,
      quantity: sub.quantity,
      mrr: this.calculateMRR(sub), // Estimated monthly recurring revenue
      renewal_date: new Date(sub.current_end * 1000).toISOString(),
    };

    await this.emitter.emit(
      this.config.tenantId,
      "razorpay",
      "subscription.synced",
      {
        id: sub.id,
        entity_type: "subscription",
        source: "razorpay",
        source_id: sub.id,
        name: `Subscription ${sub.id}`,
        merge_fields: mergeFields,
        customer_id: sub.customer_id,
        created_at: new Date(sub.created_at * 1000).toISOString(),
      },
      { idempotency_key: `subscription-razorpay-${sub.id}` }
    );
  }

  /**
   * Map Razorpay invoice status to unified payment status
   */
  private mapInvoicePaymentStatus(invoice: RazorpayInvoice): string {
    switch (invoice.status) {
      case "paid":
        return "paid";
      case "issued":
        return "pending";
      case "expired":
        return "overdue";
      case "cancelled":
        return "cancelled";
      default:
        return "unknown";
    }
  }

  /**
   * Calculate days overdue based on due_date
   */
  private calculateDaysOverdue(invoice: RazorpayInvoice): number {
    if (invoice.status === "paid" || invoice.paid_at) return 0;

    const now = Date.now();
    const dueDate = invoice.due_date * 1000;

    if (now > dueDate) {
      return Math.floor((now - dueDate) / (1000 * 60 * 60 * 24));
    }

    return 0;
  }

  /**
   * Calculate MRR from subscription
   * Assumes monthly or annual billing; returns normalized monthly value
   */
  private calculateMRR(subscription: RazorpaySubscription): number {
    // In real implementation, fetch plan details to get price
    // For now, return 0 — plan details would come from separate sync
    return 0;
  }

  /**
   * Run full sync (customers, invoices, subscriptions)
   */
  async runFullSync(): Promise<{
    customers: number;
    invoices: number;
    subscriptions: number;
  }> {
    console.log("[Razorpay] Starting full sync...");

    const [customers, invoices, subscriptions] = await Promise.all([
      this.syncCustomers(),
      this.syncInvoices(),
      this.syncSubscriptions(),
    ]);

    console.log(
      `[Razorpay] Sync complete: ${customers} customers, ${invoices} invoices, ${subscriptions} subscriptions`
    );

    return { customers, invoices, subscriptions };
  }
}

/**
 * Factory function to create and configure Razorpay connector
 */
export function createRazorpayConnector(
  keyId: string,
  keySecret: string,
  tenantId: string,
  spineUrl?: string
): RazorpayConnector {
  return new RazorpayConnector({ keyId, keySecret, tenantId }, spineUrl);
}
