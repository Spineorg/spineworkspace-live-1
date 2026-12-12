/**
 * Inter-Domain Interaction Contracts & Event Cascading Engine
 *
 * Implements Canon 6.1 §5 and 05-SPINE-SCHEMA-BUSINESS-CONTEXT-STANDARD:
 * - Cross-domain interaction rules centered on the Account anchor
 * - Signal propagation across Revenue, CS, Support, Product, Finance, Comms, and AI
 */

import { BaseAccount } from "./account-base-schema.js";

export type FunctionalDomain =
  | "Revenue"
  | "CustomerSuccess"
  | "Support"
  | "ProductEngineering"
  | "Finance"
  | "Communications"
  | "AIExecution";

export interface DomainEvent {
  event_id: string;
  source_domain: FunctionalDomain;
  account_id: string;
  event_type: string;
  timestamp: string;
  payload: Record<string, unknown>;
}

export interface CascadingSignal {
  signal_id: string;
  target_domain: FunctionalDomain;
  account_id: string;
  signal_name: string;
  severity: "info" | "warning" | "critical";
  description: string;
  recommended_action?: string;
  created_at: string;
}

export interface DomainInteractionResult {
  updated_account: BaseAccount;
  cascading_signals: CascadingSignal[];
}

export type InteractionRuleHandler = (
  account: BaseAccount,
  event: DomainEvent
) => {
  accountMutation: Partial<BaseAccount>;
  kpiMutation?: Partial<BaseAccount["kpis"]>;
  signals: Omit<CascadingSignal, "signal_id" | "account_id" | "created_at">[];
};

export class DomainInteractionEngine {
  private rules = new Map<string, InteractionRuleHandler>();

  constructor() {
    this.registerDefaultRules();
  }

  /**
   * Register a domain interaction rule for a specific event type.
   */
  public registerRule(eventType: string, handler: InteractionRuleHandler): void {
    this.rules.set(eventType, handler);
  }

  /**
   * Process a domain event against an Account, applying mutations and generating cascading signals.
   */
  public processEvent(account: BaseAccount, event: DomainEvent): DomainInteractionResult {
    if (account.id !== event.account_id) {
      throw new Error(
        `Event account_id (${event.account_id}) does not match Account id (${account.id})`
      );
    }

    const handler = this.rules.get(event.event_type);
    if (!handler) {
      // Default: no-op if no specific interaction rule is registered
      return {
        updated_account: account,
        cascading_signals: [],
      };
    }

    const outcome = handler(account, event);
    const now = new Date().toISOString();

    const updatedAccount: BaseAccount = {
      ...account,
      ...outcome.accountMutation,
      kpis: {
        ...account.kpis,
        ...outcome.kpiMutation,
      },
      updated_at: now,
    };

    const cascading_signals: CascadingSignal[] = outcome.signals.map((s, idx) => ({
      signal_id: `sig_${event.event_id}_${idx + 1}`,
      account_id: account.id,
      target_domain: s.target_domain,
      signal_name: s.signal_name,
      severity: s.severity,
      description: s.description,
      recommended_action: s.recommended_action,
      created_at: now,
    }));

    return {
      updated_account: updatedAccount,
      cascading_signals,
    };
  }

  private registerDefaultRules(): void {
    // 1. Support -> CS & Revenue (Ticket Escalated)
    this.registerRule("SUPPORT_TICKET_ESCALATED", (account, event) => {
      const isCritical =
        event.payload.priority === "urgent" || event.payload.priority === "critical";
      const openCount = account.kpis.open_tickets_count + 1;
      const criticalCount = isCritical
        ? account.kpis.unresolved_critical_incidents + 1
        : account.kpis.unresolved_critical_incidents;

      // Drop health score when critical incident occurs
      const currentHealth = account.kpis.health_score ?? 80;
      const newHealth = Math.max(0, isCritical ? currentHealth - 25 : currentHealth - 10);
      const churnRisk = newHealth < 50 ? 0.75 : 0.35;

      return {
        accountMutation: {},
        kpiMutation: {
          open_tickets_count: openCount,
          unresolved_critical_incidents: criticalCount,
          health_score: newHealth,
          health_category: newHealth < 50 ? "at_risk" : "healthy",
          churn_risk_score: churnRisk,
        },
        signals: [
          {
            target_domain: "CustomerSuccess",
            signal_name: "CS_CHURN_RISK_ELEVATED",
            severity: isCritical ? "critical" : "warning",
            description: `Critical support escalation on ${account.name}. Health dropped to ${newHealth}.`,
            recommended_action: "CSM executive sponsor outreach within 24 hours.",
          },
          {
            target_domain: "Revenue",
            signal_name: "REVENUE_RENEWAL_FORECAST_RISK",
            severity: "warning",
            description: `Account ${account.name} health degraded due to unresolved support escalations.`,
            recommended_action: "Review upcoming renewal timeline with AE.",
          },
        ],
      };
    });

    // 2. Product -> CS & Support (Feature Shipped)
    this.registerRule("PRODUCT_FEATURE_SHIPPED", (account, event) => {
      const featureName = String(event.payload.feature_name ?? "Requested Feature");
      const currentAdoption = account.kpis.product_adoption_rate ?? 0.5;
      const newAdoption = Math.min(1.0, currentAdoption + 0.15);

      return {
        accountMutation: {},
        kpiMutation: {
          product_adoption_rate: newAdoption,
        },
        signals: [
          {
            target_domain: "CustomerSuccess",
            signal_name: "FEATURE_RELEASE_ADOPTION_OPPORTUNITY",
            severity: "info",
            description: `Feature "${featureName}" requested by ${account.name} has shipped.`,
            recommended_action: "Notify primary user contacts and offer onboarding walkthrough.",
          },
          {
            target_domain: "Support",
            signal_name: "SUPPORT_BACKLOG_DEFLECTION",
            severity: "info",
            description: `Related feature shipped: can resolve tickets waiting on "${featureName}".`,
            recommended_action: "Check open tickets for closure verification.",
          },
        ],
      };
    });

    // 3. Finance -> Revenue & CS (Invoice Payment Overdue)
    this.registerRule("FINANCE_INVOICE_OVERDUE", (account, event) => {
      const daysOverdue = Number(event.payload.days_overdue ?? 30);
      const isSevere = daysOverdue >= 30;

      return {
        accountMutation: {},
        kpiMutation: {
          churn_risk_score: Math.min(1.0, (account.kpis.churn_risk_score ?? 0.2) + 0.3),
        },
        signals: [
          {
            target_domain: "Revenue",
            signal_name: "REVENUE_EXPANSION_LOCKED",
            severity: "warning",
            description: `Invoice overdue by ${daysOverdue} days for ${account.name}. Expansion proposals paused.`,
            recommended_action: "Coordinate with finance before quoting upgrades.",
          },
          {
            target_domain: "CustomerSuccess",
            signal_name: "CS_COMMERCIAL_DELINQUENCY_NOTICE",
            severity: isSevere ? "critical" : "warning",
            description: `Account payment delinquency risk. Potential service suspension flag.`,
            recommended_action: "Reach out to billing contact to verify AP processing.",
          },
        ],
      };
    });
  }
}
