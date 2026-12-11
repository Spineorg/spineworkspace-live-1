/**
 * ADK Capability Registry
 *
 * Defines ALL capabilities the system exposes.
 * Capabilities are STABLE — they never change even when implementations do.
 * This is the MuleSoft RAML equivalent for AI consumption.
 */

import type { Capability } from "./types";

/** Built-in capabilities — the stable contract */
export const BUILTIN_CAPABILITIES: Capability[] = [
  // ─── TOOL CAPABILITIES (CRM, email, calendar, project, document, task, file, contact, deal) ───────────────────────────────
  {
    name: "crm.read",
    description: "Read CRM data (HubSpot, Salesforce, Pipedrive, Zoho, etc.)",
    min_tier: "starter",
    scopes: ["read:crm"],
    requires_connector: false,
    routing: {
      primary: { type: "NANGO_PROXY", target: "hubspot", strategy: "service_call" },
      fallback: { type: "NANGO_PROXY", target: "salesforce", strategy: "service_call" },
    },
  },
  {
    name: "crm.write",
    description: "Write/create CRM records (HubSpot, Salesforce, etc.)",
    min_tier: "starter",
    scopes: ["write:crm"],
    requires_connector: false,
    routing: {
      primary: { type: "NANGO_PROXY", target: "hubspot", strategy: "service_call" },
    },
  },
  {
    name: "email.read",
    description: "Read emails and threads (Gmail, Outlook, etc.)",
    min_tier: "starter",
    scopes: ["read:email"],
    requires_connector: false,
    routing: {
      primary: { type: "NANGO_PROXY", target: "gmail", strategy: "service_call" },
      fallback: { type: "NANGO_PROXY", target: "outlook", strategy: "service_call" },
    },
  },
  {
    name: "email.send",
    description: "Send emails (Gmail, Outlook, etc.)",
    min_tier: "starter",
    scopes: ["write:email"],
    requires_connector: false,
    routing: {
      primary: { type: "NANGO_PROXY", target: "gmail", strategy: "service_call" },
    },
  },
  {
    name: "calendar.read",
    description: "Read calendar events and schedules (Google Calendar, etc.)",
    min_tier: "starter",
    scopes: ["read:calendar"],
    requires_connector: false,
    routing: {
      primary: { type: "NANGO_PROXY", target: "google-calendar", strategy: "service_call" },
    },
  },
  {
    name: "calendar.write",
    description: "Create/update calendar events (Google Calendar, etc.)",
    min_tier: "starter",
    scopes: ["write:calendar"],
    requires_connector: false,
    routing: {
      primary: { type: "NANGO_PROXY", target: "google-calendar", strategy: "service_call" },
    },
  },
  {
    name: "project.read",
    description: "Read project data (Jira, Asana, Monday.com, ClickUp, etc.)",
    min_tier: "starter",
    scopes: ["read:project"],
    requires_connector: false,
    routing: {
      primary: { type: "NANGO_PROXY", target: "jira", strategy: "service_call" },
      fallback: { type: "NANGO_PROXY", target: "asana", strategy: "service_call" },
    },
  },
  {
    name: "project.write",
    description: "Create/update projects and tasks (Jira, Asana, etc.)",
    min_tier: "starter",
    scopes: ["write:project"],
    requires_connector: false,
    routing: {
      primary: { type: "NANGO_PROXY", target: "jira", strategy: "service_call" },
    },
  },
  {
    name: "document.read",
    description: "Read documents and files (Google Drive, Notion, Dropbox, etc.)",
    min_tier: "starter",
    scopes: ["read:document"],
    requires_connector: false,
    routing: {
      primary: { type: "NANGO_PROXY", target: "google-drive", strategy: "service_call" },
      fallback: { type: "NANGO_PROXY", target: "notion", strategy: "service_call" },
    },
  },
  {
    name: "document.write",
    description: "Create/upload documents (Google Drive, Notion, Dropbox, etc.)",
    min_tier: "starter",
    scopes: ["write:document"],
    requires_connector: false,
    routing: {
      primary: { type: "NANGO_PROXY", target: "google-drive", strategy: "service_call" },
    },
  },
  {
    name: "task.read",
    description: "Read tasks and todo items (Todoist, Trello, Asana, etc.)",
    min_tier: "starter",
    scopes: ["read:task"],
    requires_connector: false,
    routing: {
      primary: { type: "NANGO_PROXY", target: "todoist", strategy: "service_call" },
      fallback: { type: "NANGO_PROXY", target: "trello", strategy: "service_call" },
    },
  },
  {
    name: "task.write",
    description: "Create/update tasks and todo items (Todoist, Trello, Asana, etc.)",
    min_tier: "starter",
    scopes: ["write:task"],
    requires_connector: false,
    routing: {
      primary: { type: "NANGO_PROXY", target: "todoist", strategy: "service_call" },
    },
  },
  {
    name: "file.read",
    description: "Read files and attachments (Google Drive, Dropbox, OneDrive, etc.)",
    min_tier: "starter",
    scopes: ["read:file"],
    requires_connector: false,
    routing: {
      primary: { type: "NANGO_PROXY", target: "google-drive", strategy: "service_call" },
      fallback: { type: "NANGO_PROXY", target: "dropbox", strategy: "service_call" },
    },
  },
  {
    name: "file.write",
    description: "Upload/create files (Google Drive, Dropbox, OneDrive, etc.)",
    min_tier: "starter",
    scopes: ["write:file"],
    requires_connector: false,
    routing: {
      primary: { type: "NANGO_PROXY", target: "google-drive", strategy: "service_call" },
    },
  },
  {
    name: "contact.read",
    description: "Read contacts and people data (HubSpot, Salesforce, Gmail, etc.)",
    min_tier: "free",
    scopes: ["read:contact"],
    requires_connector: false,
    routing: {
      primary: { type: "NANGO_PROXY", target: "hubspot", strategy: "service_call" },
      fallback: { type: "NANGO_PROXY", target: "salesforce", strategy: "service_call" },
    },
  },
  {
    name: "contact.write",
    description: "Create/update contacts (HubSpot, Salesforce, Gmail, etc.)",
    min_tier: "starter",
    scopes: ["write:contact"],
    requires_connector: false,
    routing: {
      primary: { type: "NANGO_PROXY", target: "hubspot", strategy: "service_call" },
    },
  },
  {
    name: "deal.read",
    description: "Read deals and opportunities (HubSpot, Salesforce, Pipedrive, etc.)",
    min_tier: "starter",
    scopes: ["read:deal"],
    requires_connector: false,
    routing: {
      primary: { type: "NANGO_PROXY", target: "hubspot", strategy: "service_call" },
      fallback: { type: "NANGO_PROXY", target: "salesforce", strategy: "service_call" },
    },
  },
  {
    name: "deal.write",
    description: "Create/update deals and opportunities (HubSpot, Salesforce, etc.)",
    min_tier: "starter",
    scopes: ["write:deal"],
    requires_connector: false,
    routing: {
      primary: { type: "NANGO_PROXY", target: "hubspot", strategy: "service_call" },
    },
  },
];

/**
 * Capability Registry — KV-cached, TTL-managed
 */
export class CapabilityRegistry {
  private capabilities: Map<string, Capability>;
  private kv: KVNamespace | null;
  private readonly REGISTRY_TTL = 24 * 60 * 60; // 24 hours

  constructor(capabilities: Capability[] = BUILTIN_CAPABILITIES, kv?: KVNamespace) {
    this.capabilities = new Map(capabilities.map((c) => [c.name, c]));
    this.kv = kv || null;
  }

  /** Get a capability by name */
  get(name: string): Capability | undefined {
    return this.capabilities.get(name);
  }

  /** List all capabilities (optionally filtered by tier) */
  list(maxTier?: string): Capability[] {
    const tierOrder = ["free", "starter", "pro", "enterprise"];
    const all = Array.from(this.capabilities.values());
    if (!maxTier) return all;
    const maxIdx = tierOrder.indexOf(maxTier);
    return all.filter((c) => tierOrder.indexOf(c.min_tier) <= maxIdx);
  }

  /** Check if a capability exists */
  has(name: string): boolean {
    return this.capabilities.has(name);
  }

  /** Register a custom capability (for plugins/extensions) */
  register(capability: Capability): void {
    this.capabilities.set(capability.name, capability);
  }

  /** Cache the registry to KV (24h TTL) */
  async cache(): Promise<void> {
    if (!this.kv) return;
    const serialized = JSON.stringify(Array.from(this.capabilities.values()));
    await this.kv.put("adk:capability_registry", serialized, { expirationTtl: this.REGISTRY_TTL });
  }

  /** Load from KV cache (returns false if cache miss) */
  async loadFromCache(): Promise<boolean> {
    if (!this.kv) return false;
    const cached = await this.kv.get("adk:capability_registry");
    if (!cached) return false;
    const capabilities: Capability[] = JSON.parse(cached);
    this.capabilities = new Map(capabilities.map((c) => [c.name, c]));
    return true;
  }
}
