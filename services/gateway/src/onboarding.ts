/**
 * @deprecated SUPERSEDED - DO NOT USE OR IMPORT.
 *
 * This legacy onboarding service implemented an unverified, pre-Topology-C flow
 * (10 hardcoded roles, connector shopping, and `UPDATE users SET role`).
 * It is completely unused and superseded by:
 *   - `@spineworkspace/workbench-config` (canonical roles and projections)
 *   - `services/gateway/src/auth.ts` (`handleUpdate` / `updateWorkProfile`)
 *   - `apps/web/app/api/onboarding/start-workspace/route.ts` (Next.js onboarding state machine)
 *
 * Retained temporarily for backward reference; slated for full deletion.
 */

import type { Env } from "./index";

export interface OnboardingContext {
  userId: string;
  email: string;
  name: string;
  tenantId: string;
  isNewUser: boolean;
  createdAt: string;
}

export interface RoleOption {
  role: string;
  label: string;
  description: string;
  suggestedCategories: string[];
  suggestedConnectors: string[];
  defaultDomain: string;
  defaultView: string;
}

export interface ConnectorOption {
  id: string;
  name: string;
  category:
    | "crm"
    | "support"
    | "billing"
    | "finance"
    | "marketing"
    | "analytics"
    | "communication"
    | "productivity"
    | "project"
    | "engineering"
    | "hr"
    | "security"
    | "enrichment"
    | "accounting"
    | "communications";
  description: string;
  icon: string;
  tier: "free" | "starter" | "pro" | "enterprise";
}

export interface OnboardingWizardConfig {
  step: number; // 1: role selection, 2: connector selection, 3: review
  roles: RoleOption[];
  connectors: ConnectorOption[];
  suggestedConnectorsForRole: string[];
  selectedRole?: string;
  selectedConnectors?: string[];
}

/**
 * Check if user exists in tenant
 * Returns true if user already completed onboarding
 */
export async function userExistsInTenant(
  db: D1Database,
  email: string,
  tenantId: string
): Promise<boolean> {
  const result = await db
    .prepare(
      "SELECT id FROM users WHERE email = ? AND tenant_id = ? AND onboarding_completed_at IS NOT NULL"
    )
    .bind(email, tenantId)
    .first();

  return !!result;
}

/**
 * Get or create user in tenant
 * Called immediately after OAuth callback
 */
export async function getOrCreateUser(
  db: D1Database,
  email: string,
  name: string,
  tenantId: string
): Promise<OnboardingContext> {
  const now = new Date().toISOString();
  const userId = `user-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  // Check if user exists
  const existing = await db
    .prepare("SELECT id, created_at FROM users WHERE email = ? AND tenant_id = ?")
    .bind(email, tenantId)
    .first<{ id: string; created_at: string }>();

  if (existing) {
    return {
      userId: existing.id,
      email,
      name,
      tenantId,
      isNewUser: false,
      createdAt: existing.created_at,
    };
  }

  // Create new user
  await db
    .prepare(
      `INSERT INTO users (id, email, name, tenant_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .bind(userId, email, name, tenantId, now, now)
    .run();

  return {
    userId,
    email,
    name,
    tenantId,
    isNewUser: true,
    createdAt: now,
  };
}

/**
 * Get available roles for onboarding
 * Used to populate Step 1 of onboarding wizard
 */
export async function getRoleOptions(): Promise<RoleOption[]> {
  return [
    {
      role: "sales_rep",
      label: "Sales Representative",
      description: "Manage your personal pipeline, leads, and deals",
      suggestedCategories: ["crm", "communication", "productivity"],
      suggestedConnectors: ["salesforce", "apollo", "gmail", "linkedin"],
      defaultDomain: "salesops",
      defaultView: "pipeline",
    },
    {
      role: "sales_manager",
      label: "Sales Manager",
      description: "Oversee team performance, forecasts, and coaching",
      suggestedCategories: ["crm", "communication", "productivity", "billing"],
      suggestedConnectors: ["salesforce", "gmail", "slack", "zoom"],
      defaultDomain: "salesops",
      defaultView: "team-pipeline",
    },
    {
      role: "cs_manager",
      label: "CS Manager",
      description: "Track account health, renewal calendar, and NRR",
      suggestedCategories: ["crm", "support", "communication"],
      suggestedConnectors: ["salesforce", "zendesk", "intercom", "slack"],
      defaultDomain: "account-success",
      defaultView: "health-dashboard",
    },
    {
      role: "cs_specialist",
      label: "CS Specialist",
      description: "Manage customer accounts and success plans",
      suggestedCategories: ["crm", "support", "communication"],
      suggestedConnectors: ["salesforce", "zendesk", "intercom"],
      defaultDomain: "account-success",
      defaultView: "accounts",
    },
    {
      role: "finance_manager",
      label: "Finance Manager",
      description: "Monitor cash flow, MRR, and financial forecasts",
      suggestedCategories: ["finance", "billing", "crm"],
      suggestedConnectors: ["quickbooks", "stripe", "razorpay", "salesforce"],
      defaultDomain: "revops",
      defaultView: "cash-flow",
    },
    {
      role: "support_lead",
      label: "Support Lead",
      description: "Manage ticket queue and team performance",
      suggestedCategories: ["support", "communication", "project"],
      suggestedConnectors: ["zendesk", "slack", "salesforce"],
      defaultDomain: "account-success",
      defaultView: "tickets",
    },
    {
      role: "engineering_lead",
      label: "Engineering Lead",
      description: "Track project velocity and deployments",
      suggestedCategories: ["engineering", "project", "communication"],
      suggestedConnectors: ["github", "jira", "slack"],
      defaultDomain: "personal",
      defaultView: "projects",
    },
    {
      role: "marketing_manager",
      label: "Marketing Manager",
      description: "Monitor campaigns and lead sources",
      suggestedCategories: ["marketing", "analytics", "communication"],
      suggestedConnectors: ["hubspot", "google-analytics", "linkedin-ads"],
      defaultDomain: "personal",
      defaultView: "campaigns",
    },
    {
      role: "ops_manager",
      label: "Operations Manager",
      description: "System health and process monitoring",
      suggestedCategories: ["project", "communication", "productivity"],
      suggestedConnectors: ["slack", "jira", "google-workspace"],
      defaultDomain: "spineworkspace-apac",
      defaultView: "operations",
    },
    {
      role: "ceo",
      label: "CEO / Executive",
      description: "Complete visibility across organization",
      suggestedCategories: ["crm", "billing", "finance", "communication"],
      suggestedConnectors: ["salesforce", "stripe", "quickbooks", "slack"],
      defaultDomain: "spineworkspace-apac",
      defaultView: "executive",
    },
  ];
}

/**
 * Get available connectors for selection
 * Filtered by subscription tier
 */
export async function getAvailableConnectors(tier: string = "starter"): Promise<ConnectorOption[]> {
  const allConnectors: ConnectorOption[] = [
    {
      id: "salesforce",
      name: "Salesforce",
      category: "crm",
      description: "Sync leads, contacts, deals, and accounts",
      icon: "salesforce",
      tier: "starter",
    },
    {
      id: "freshsales",
      name: "Freshsales",
      category: "crm",
      description: "Lightweight CRM for B2B sales teams",
      icon: "freshsales",
      tier: "starter",
    },
    {
      id: "hubspot",
      name: "HubSpot",
      category: "crm",
      description: "All-in-one customer platform",
      icon: "hubspot",
      tier: "starter",
    },
    {
      id: "apollo",
      name: "Apollo",
      category: "enrichment",
      description: "Sales intelligence and enrichment",
      icon: "apollo",
      tier: "starter",
    },
    {
      id: "stripe",
      name: "Stripe",
      category: "accounting",
      description: "Payments and subscription management",
      icon: "stripe",
      tier: "starter",
    },
    {
      id: "razorpay",
      name: "Razorpay",
      category: "accounting",
      description: "Indian payments and invoicing",
      icon: "razorpay",
      tier: "starter",
    },
    {
      id: "quickbooks",
      name: "QuickBooks",
      category: "accounting",
      description: "Financial accounting and reporting",
      icon: "quickbooks",
      tier: "pro",
    },
    {
      id: "zendesk",
      name: "Zendesk",
      category: "communications",
      description: "Customer support tickets and automation",
      icon: "zendesk",
      tier: "starter",
    },
    {
      id: "intercom",
      name: "Intercom",
      category: "communications",
      description: "Customer communication platform",
      icon: "intercom",
      tier: "starter",
    },
    {
      id: "gmail",
      name: "Gmail",
      category: "communications",
      description: "Email integration and threading",
      icon: "gmail",
      tier: "free",
    },
    {
      id: "slack",
      name: "Slack",
      category: "communications",
      description: "Team messaging and notifications",
      icon: "slack",
      tier: "free",
    },
    {
      id: "zoom",
      name: "Zoom",
      category: "communications",
      description: "Meeting recordings and insights",
      icon: "zoom",
      tier: "starter",
    },
    {
      id: "github",
      name: "GitHub",
      category: "analytics",
      description: "Repository and deployment tracking",
      icon: "github",
      tier: "starter",
    },
    {
      id: "jira",
      name: "Jira",
      category: "analytics",
      description: "Issue tracking and project management",
      icon: "jira",
      tier: "starter",
    },
    {
      id: "google-analytics",
      name: "Google Analytics",
      category: "analytics",
      description: "Website and app analytics",
      icon: "google-analytics",
      tier: "pro",
    },
  ];

  // Filter by tier
  const tierHierarchy: Record<string, number> = {
    free: 0,
    starter: 1,
    pro: 2,
    enterprise: 3,
  };

  const userTierLevel = tierHierarchy[tier] || 0;

  return allConnectors.filter((c) => tierHierarchy[c.tier] <= userTierLevel);
}

/**
 * Save onboarding preferences and complete onboarding
 * Stores: selected role, selected connectors, and marks user as onboarded
 */
export async function completeOnboarding(
  db: D1Database,
  userId: string,
  tenantId: string,
  selectedRole: string,
  selectedConnectors: string[]
): Promise<boolean> {
  const now = new Date().toISOString();

  try {
    // Update user profile with role
    await db
      .prepare(
        `UPDATE users 
         SET role = ?, onboarding_completed_at = ?, updated_at = ? 
         WHERE id = ? AND tenant_id = ?`
      )
      .bind(selectedRole, now, now, userId, tenantId)
      .run();

    // Store connector selections in tenant_spine_config
    await db
      .prepare(
        `INSERT OR REPLACE INTO tenant_spine_config 
         (tenant_id, connected_connectors, subscription_tier, updated_at)
         VALUES (?, ?, 'starter', ?)`
      )
      .bind(tenantId, JSON.stringify(selectedConnectors), now)
      .run();

    // Log onboarding event
    await db
      .prepare(
        `INSERT INTO audit_log (id, tenant_id, user_id, event_type, data, created_at)
         VALUES (?, ?, ?, 'onboarding_completed', ?, ?)`
      )
      .bind(
        `audit-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        tenantId,
        userId,
        JSON.stringify({ role: selectedRole, connectors: selectedConnectors }),
        now
      )
      .run();

    return true;
  } catch (error) {
    console.error("[Onboarding] Failed to complete:", error);
    return false;
  }
}

/**
 * Get onboarding wizard configuration for a user
 * Returns the current step and available options
 */
export async function getOnboardingWizardConfig(
  step: number,
  selectedRole?: string
): Promise<OnboardingWizardConfig> {
  const roles = await getRoleOptions();
  const connectors = await getAvailableConnectors("starter");

  const suggestedConnectorsForRole = selectedRole
    ? roles.find((r: RoleOption) => r.role === selectedRole)?.suggestedConnectors || []
    : [];

  return {
    step,
    roles,
    connectors,
    suggestedConnectorsForRole,
    selectedRole,
    selectedConnectors: [],
  };
}
