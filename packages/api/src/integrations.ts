import { Hono } from "hono";

interface Env {
  DB: D1Database;
}

const app = new Hono<{ Bindings: Env }>();

/* ─── Connection Center ─── */

interface IntegrationConnection {
  id: string;
  name: string;
  platform: string;
  category:
    | "AI"
    | "Development"
    | "CRM"
    | "Communication"
    | "Productivity"
    | "Operations"
    | "Finance"
    | "Marketing"
    | "Support";
  status: "connected" | "needs_auth" | "unavailable";
  health: number;
  lastSync?: string;
  capabilities: string[];
  requiredAction?: string;
}

interface Capability {
  id: string;
  name: string;
  description: string;
  category:
    | "AI"
    | "Development"
    | "CRM"
    | "Communication"
    | "Productivity"
    | "Operations"
    | "Finance"
    | "Marketing"
    | "Support";
  status: "available" | "beta" | "planning" | "deprecated";
  capabilities: string[];
  requiredConnections: string[];
  requiresSetup?: boolean;
  setupInstructions?: string;
}

const INTEGRATIONS: IntegrationConnection[] = [
  {
    id: "gmail",
    name: "Gmail",
    platform: "Google",
    category: "Communication",
    status: "connected",
    health: 98,
    lastSync: "2 minutes ago",
    capabilities: ["Read emails", "Send emails"],
  },
  {
    id: "google-calendar",
    name: "Google Calendar",
    platform: "Google",
    category: "Productivity",
    status: "connected",
    health: 96,
    lastSync: "5 minutes ago",
    capabilities: ["List events", "Get event details"],
  },
  {
    id: "cloudflare-docs",
    name: "Cloudflare Docs",
    platform: "Cloudflare",
    category: "Development",
    status: "connected",
    health: 99,
    lastSync: "10 minutes ago",
    capabilities: ["Deploy workers", "Query docs"],
  },
  {
    id: "firecrawl",
    name: "Firecrawl",
    platform: "Firecrawl",
    category: "Development",
    status: "connected",
    health: 95,
    lastSync: "15 minutes ago",
    capabilities: ["Web scraping", "Content extraction"],
  },
  {
    id: "huggingface",
    name: "Hugging Face",
    platform: "Hugging Face",
    category: "AI",
    status: "connected",
    health: 88,
    lastSync: "30 minutes ago",
    capabilities: ["Model access", "Datasets"],
  },
  {
    id: "playwright",
    name: "Playwright",
    platform: "Playwright",
    category: "Development",
    status: "connected",
    health: 92,
    lastSync: "25 minutes ago",
    capabilities: ["Browser automation", "Testing"],
  },
  {
    id: "github",
    name: "GitHub",
    platform: "GitHub",
    category: "Development",
    status: "needs_auth",
    health: 0,
    capabilities: ["Query repos", "Read files"],
    requiredAction: "Connect GitHub account",
  },
  {
    id: "hubspot",
    name: "HubSpot",
    platform: "HubSpot",
    category: "CRM",
    status: "needs_auth",
    health: 0,
    capabilities: ["Contact management", "Deal tracking"],
    requiredAction: "Configure HubSpot OAuth",
  },
  {
    id: "stripe",
    name: "Stripe",
    platform: "Stripe",
    category: "Finance",
    status: "needs_auth",
    health: 0,
    capabilities: ["Payment processing", "Billing"],
    requiredAction: "Connect Stripe account",
  },
  {
    id: "notion",
    name: "Notion",
    platform: "Notion",
    category: "Productivity",
    status: "needs_auth",
    health: 0,
    capabilities: ["Page access", "Database queries"],
    requiredAction: "Browser authorization required",
  },
  {
    id: "supabase",
    name: "Supabase",
    platform: "Supabase",
    category: "Development",
    status: "needs_auth",
    health: 0,
    capabilities: ["Database access", "Auth"],
    requiredAction: "Configure connection string",
  },
  {
    id: "filesystem-integration",
    name: "Filesystem",
    platform: "Local",
    category: "Development",
    status: "connected",
    health: 85,
    lastSync: "1 hour ago",
    capabilities: ["File operations", "Path traversal"],
  },
  {
    id: "postgres-integration",
    name: "PostgreSQL",
    platform: "PostgreSQL",
    category: "Development",
    status: "unavailable",
    health: 0,
    capabilities: ["Query database"],
    requiredAction: "Service not listening on localhost",
  },
];

const CAPABILITIES: Capability[] = [
  {
    id: "read-gmail",
    name: "Read Gmail",
    description: "Access and read email messages from Gmail accounts.",
    category: "Communication",
    status: "available",
    capabilities: ["Read emails", "Filter by sender", "Search messages"],
    requiredConnections: ["Gmail"],
    requiresSetup: false,
  },
  {
    id: "send-email",
    name: "Send Email",
    description: "Send emails through connected email providers (Gmail, Outlook).",
    category: "Communication",
    status: "available",
    capabilities: ["Send emails", "Send to multiple recipients", "Include attachments"],
    requiredConnections: ["Gmail"],
    requiresSetup: false,
  },
  {
    id: "read-calendar",
    name: "Read Calendar",
    description: "Access calendar events and schedule information.",
    category: "Productivity",
    status: "available",
    capabilities: ["List events", "Get event details", "Create schedules"],
    requiredConnections: ["Google Calendar"],
    requiresSetup: false,
  },
  {
    id: "deploy-cloudflare-worker",
    name: "Deploy Cloudflare Worker",
    description: "Deploy and manage Cloudflare Workers from code.",
    category: "Development",
    status: "available",
    capabilities: ["Create workers", "Deploy code", "Manage environments"],
    requiredConnections: ["Cloudflare"],
    requiresSetup: false,
  },
  {
    id: "query-github",
    name: "Query GitHub",
    description: "Search and retrieve GitHub repository information.",
    category: "Development",
    status: "available",
    capabilities: ["Search repos", "Read files", "Get issues/PRs"],
    requiredConnections: ["GitHub"],
    requiresSetup: false,
  },
  {
    id: "search-knowledge",
    name: "Search Knowledge",
    description: "Search across all integrated knowledge sources.",
    category: "Operations",
    status: "available",
    capabilities: ["Unified search", "Context aggregation", "Source filtering"],
    requiredConnections: ["Knowledge Bank", "Org Memory"],
    requiresSetup: false,
  },
  {
    id: "generate-customer-health",
    name: "Generate Customer Health",
    description: "Analyze customer data and generate health scores and insights.",
    category: "Operations",
    status: "available",
    capabilities: ["Calculate scores", "Identify risks", "Generate reports"],
    requiredConnections: ["CRM Data", "Usage Analytics"],
    requiresSetup: true,
    setupInstructions: "Connect CRM and configure usage metrics first",
  },
  {
    id: "run-marketing-campaign",
    name: "Run Marketing Campaign",
    description: "Execute marketing automation campaigns across channels.",
    category: "Marketing",
    status: "available",
    capabilities: ["Email campaigns", "Social media", "Analytics"],
    requiredConnections: ["Email Service", "Social Platforms"],
    requiresSetup: true,
    setupInstructions: "Configure email templates and social accounts",
  },
  {
    id: "execute-sales-workflow",
    name: "Execute Sales Workflow",
    description: "Automate sales processes like lead qualification and follow-up.",
    category: "Sales",
    status: "available",
    capabilities: ["Lead capture", "Lead scoring", "Automated outreach"],
    requiredConnections: ["CRM", "Email Service", "Calendar"],
    requiresSetup: true,
    setupInstructions: "Set up CRM integration and email templates",
  },
];

/* ─── GET /api/integrations/connections ─── */

app.get("/api/integrations/connections", async (c) => {
  const url = new URL(c.req.url);
  const status = url.searchParams.get("status");
  const category = url.searchParams.get("category");

  let filtered = INTEGRATIONS;

  if (status) {
    filtered = filtered.filter((i) => i.status === status);
  }

  if (category) {
    filtered = filtered.filter((i) => i.category === category);
  }

  const categorized = filtered.reduce(
    (acc, i) => {
      if (!acc[i.status]) {
        acc[i.status] = [];
      }
      if (!acc[i.category]) {
        acc[i.category] = [];
      }
      acc[i.status].push(i);
      acc[i.category].push(i);
      return acc;
    },
    {} as Record<string, any[]>
  );

  return c.json({
    connections: filtered,
    categorized,
    total: filtered.length,
  });
});

/* ─── GET /api/integrations/capabilities ─── */

app.get("/api/integrations/capabilities", async (c) => {
  const url = new URL(c.req.url);
  const category = url.searchParams.get("category");
  const status = url.searchParams.get("status");
  const search = url.searchParams.get("search");

  let filtered = CAPABILITIES;

  if (category) {
    filtered = filtered.filter((i) => i.category === category);
  }

  if (status) {
    filtered = filtered.filter((i) => i.status === status);
  }

  if (search) {
    const searchLower = search.toLowerCase();
    filtered = filtered.filter(
      (i) =>
        i.name.toLowerCase().includes(searchLower) ||
        i.description.toLowerCase().includes(searchLower) ||
        i.capabilities.some((c) => c.toLowerCase().includes(searchLower))
    );
  }

  const categorized = filtered.reduce(
    (acc, i) => {
      if (!acc[i.category]) {
        acc[i.category] = [];
      }
      acc[i.category].push(i);
      return acc;
    },
    {} as Record<string, any[]>
  );

  return c.json({
    capabilities: filtered,
    categorized,
    total: filtered.length,
  });
});

export default app;
