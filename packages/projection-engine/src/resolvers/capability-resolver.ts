export class CapabilityResolver {
  constructor(private env: any = {}) {}

  async resolve(request: LegacyProjectionRequest): Promise<Capability[]> {
    const tenantId = request.tenant_id;
    if (!tenantId) return [];

    const [subscriptionTier, connectedConnectors, spineEntityCounts] = await Promise.all([
      this.getSubscriptionTier(tenantId),
      this.getConnectedConnectors(tenantId),
      this.getSpineEntityCounts(tenantId),
    ]);

    const capabilities: Capability[] = [];

    // Map of all possible capabilities with their requirements
    const capabilityCatalog = this.getCapabilityCatalog();

    for (const [id, catalog] of Object.entries(capabilityCatalog)) {
      const status = this.evaluateCapabilityStatus(catalog, {
        subscriptionTier,
        connectedConnectors,
        spineEntityCounts,
      });

      capabilities.push({
        id,
        name: catalog.name,
        description: catalog.description,
        category: catalog.category,
        status,
        required_connectors: catalog.required_connectors,
        connected_connectors: catalog.required_connectors.filter((c: string) =>
          connectedConnectors.includes(c)
        ),
        metadata: {
          ...catalog.metadata,
          subscription_tier_required: catalog.subscription_tier_required,
        },
      });
    }

    return capabilities;
  }

  private getCapabilityCatalog(): Record<
    string,
    {
      name: string;
      description: string;
      category: string;
      required_connectors: string[];
      subscription_tier_required: "free" | "pro" | "enterprise";
      metadata?: Record<string, any>;
    }
  > {
    return {
      // Customer Success capabilities
      cs_health_scoring: {
        name: "Customer Health Scoring",
        description:
          "Automated health scores based on product usage, engagement, support, and contract data",
        category: "Customer Success",
        required_connectors: [
          "pipedrive",
          "hubspot",
          "salesforce",
          "zendesk",
          "intercom",
          "productboard",
        ],
        subscription_tier_required: "pro",
      },
      cs_risk_detection: {
        name: "Churn Risk Detection",
        description: "ML-based risk signals from usage drops, support spikes, stakeholder changes",
        category: "Customer Success",
        required_connectors: [
          "pipedrive",
          "hubspot",
          "salesforce",
          "zendesk",
          "intercom",
          "mixpanel",
          "amplitude",
        ],
        subscription_tier_required: "pro",
      },
      cs_renewal_management: {
        name: "Renewal Management",
        description:
          "Automated renewal workflows, stakeholder mapping, and expansion opportunity detection",
        category: "Customer Success",
        required_connectors: ["pipedrive", "hubspot", "salesforce", "stripe", "chargebee"],
        subscription_tier_required: "pro",
      },
      cs_quarterly_reviews: {
        name: "QBR Automation",
        description:
          "Automated quarterly business review generation with health trends, risks, and opportunities",
        category: "Customer Success",
        required_connectors: [
          "pipedrive",
          "hubspot",
          "salesforce",
          "zendesk",
          "mixpanel",
          "notion",
        ],
        subscription_tier_required: "enterprise",
      },

      // Sales capabilities
      sales_pipeline_intelligence: {
        name: "Pipeline Intelligence",
        description:
          "Deal scoring, win probability, next best actions, and pipeline risk detection",
        category: "Sales",
        required_connectors: ["pipedrive", "hubspot", "salesforce", "outreach", "apollo"],
        subscription_tier_required: "pro",
      },
      sales_forecasting: {
        name: "Revenue Forecasting",
        description: "AI-powered revenue forecasting with scenario modeling",
        category: "Sales",
        required_connectors: ["pipedrive", "hubspot", "salesforce", "stripe"],
        subscription_tier_required: "enterprise",
      },
      sales_territory_management: {
        name: "Territory Management",
        description: "Territory planning, capacity modeling, and quota allocation",
        category: "Sales",
        required_connectors: ["pipedrive", "hubspot", "salesforce"],
        subscription_tier_required: "enterprise",
      },

      // Marketing capabilities
      marketing_attribution: {
        name: "Marketing Attribution",
        description: "Multi-touch attribution across campaigns, channels, and touchpoints",
        category: "Marketing",
        required_connectors: [
          "hubspot",
          "salesforce",
          "google_analytics",
          "google_ads",
          "meta_ads",
          "linkedin_ads",
        ],
        subscription_tier_required: "pro",
      },
      campaign_optimization: {
        name: "Campaign Optimization",
        description:
          "Automated campaign budget allocation and creative optimization recommendations",
        category: "Marketing",
        required_connectors: ["google_ads", "meta_ads", "linkedin_ads", "hubspot"],
        subscription_tier_required: "enterprise",
      },

      // Product/Engineering capabilities
      product_usage_analytics: {
        name: "Product Usage Analytics",
        description: "Feature adoption, user journey analysis, and product health metrics",
        category: "Product",
        required_connectors: ["mixpanel", "amplitude", "posthog", "heap", "postgres", "bigquery"],
        subscription_tier_required: "pro",
      },
      incident_management: {
        name: "Incident Management",
        description: "Automated incident detection, escalation, and postmortem generation",
        category: "Engineering",
        required_connectors: ["pagerduty", "opsgenie", "datadog", "newrelic", "github", "gitlab"],
        subscription_tier_required: "pro",
      },
      release_management: {
        name: "Release Management",
        description:
          "Release tracking, feature flag coordination, and deployment health monitoring",
        category: "Engineering",
        required_connectors: ["github", "gitlab", "cloudflare", "netlify", "aws", "launchdarkly"],
        subscription_tier_required: "enterprise",
      },

      // Finance capabilities
      revenue_recognition: {
        name: "Revenue Recognition",
        description:
          "Automated revenue recognition, deferred revenue tracking, and ASC 606 compliance",
        category: "Finance",
        required_connectors: ["stripe", "chargebee", "recurly", "netsuite", "quickbooks", "xero"],
        subscription_tier_required: "enterprise",
      },
      billing_automation: {
        name: "Billing Automation",
        description: "Automated invoicing, payment collection, dunning, and revenue recovery",
        category: "Finance",
        required_connectors: ["stripe", "chargebee", "recurly", "netsuite", "quickbooks"],
        subscription_tier_required: "pro",
      },

      // Operations capabilities
      vendor_management: {
        name: "Vendor Management",
        description:
          "Contract tracking, renewal automation, spend analysis, and compliance monitoring",
        category: "Operations",
        required_connectors: [
          "coupa",
          "procurify",
          "tipalti",
          "netsuite",
          "quickbooks",
          "docusign",
        ],
        subscription_tier_required: "enterprise",
      },
      contract_management: {
        name: "Contract Management",
        description: "Contract lifecycle, obligation tracking, and renewal automation",
        category: "Operations",
        required_connectors: ["docusign", "pandadoc", "conga", "salesforce", "hubspot", "notion"],
        subscription_tier_required: "pro",
      },
    };
  }

  private async getSubscriptionTier(tenantId: string): Promise<"free" | "pro" | "enterprise"> {
    if (!this.env.DB) return "free";
    try {
      const row: any = await (this.env.DB as any)
        .prepare(`SELECT subscription_tier FROM tenant_spine_config WHERE tenant_id = ?`)
        .bind(tenantId)
        .first();
      return row?.subscription_tier || "free";
    } catch {
      return "free";
    }
  }

  private async getConnectedConnectors(tenantId: string): Promise<string[]> {
    if (!this.env.DB) return [];
    try {
      const row: any = await (this.env.DB as any)
        .prepare(`SELECT connected_connectors FROM tenant_spine_config WHERE tenant_id = ?`)
        .bind(tenantId)
        .first();
      return JSON.parse(row?.connected_connectors || "[]");
    } catch {
      return [];
    }
  }

  private async getSpineEntityCounts(tenantId: string): Promise<Record<string, number>> {
    if (!this.env.DB) return {};
    try {
      const results = await this.env.DB.prepare(
        `SELECT entity_type, COUNT(*) as count FROM spine_entities WHERE tenant_id = ? GROUP BY entity_type`
      )
        .bind(tenantId)
        .all();

      const counts: Record<string, number> = {};
      for (const row of results.results || []) {
        counts[row.entity_type] = row.count;
      }
      return counts;
    } catch {
      return {};
    }
  }

  private evaluateCapabilityStatus(
    catalog: any,
    context: {
      subscriptionTier: string;
      connectedConnectors: string[];
      spineEntityCounts: Record<string, number>;
    }
  ): Capability["status"] {
    // Check subscription tier
    const tierOrder: Record<string, number> = { free: 0, pro: 1, enterprise: 2 };
    const requiredTier: string = catalog.subscription_tier_required || "free";
    const currentTier: string = context.subscriptionTier || "free";
    if ((tierOrder[requiredTier] ?? 0) > (tierOrder[currentTier] ?? 0)) {
      return "unavailable";
    }

    // Check required connectors
    const missingConnectors = catalog.required_connectors.filter(
      (c: string) => !catalog.required_connectors.includes(c)
    );

    const hasAllConnectors = missingConnectors.length === 0;
    const hasSomeConnectors = catalog.required_connectors.some((c: string) =>
      catalog.required_connectors.includes(c)
    );

    // Check minimum data presence
    const hasData = Object.keys(catalog.required_entity_types || {}).some(
      (type: string) => (catalog.required_entity_counts?.[type] || 0) > 0
    );

    if (!hasAllConnectors && !hasSomeConnectors) {
      return "unavailable";
    }
    if (!hasAllConnectors || !hasData) {
      return "degraded";
    }
    if (hasAllConnectors && hasData) {
      return "active";
    }
    return "configured";
  }
}

interface Capability {
  id: string;
  name: string;
  description: string;
  category: string;
  status: string;
  required_connectors: string[];
  connected_connectors: string[];
  metadata: Record<string, any>;
}

interface LegacyProjectionRequest {
  tenant_id: string;
  user_id?: string;
  department: string;
}
