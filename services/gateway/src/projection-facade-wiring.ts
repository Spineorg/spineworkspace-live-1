/**
 * Projection Engine Facade Wiring
 *
 * Wire the 12 facades from the Projection Engine through the Gateway.
 * These facades handle the data transformations between canonical (storage) and projected (UI) layers.
 */

import type { PlatformContext, Capability } from "@spineworkspace/sdk/contracts";

/**
 * Projection types for the 12 facades mentioned in the diagram:
 * 1. ExecutiveDashboard
 * 2. TwinInterface
 * 3. MorningContext
 * 4. Entity360
 * 5. GovernanceBoard
 * 6. Inbox
 * 7. AccountHealth
 * 8. RenewalForecast
 * 9. MCPConsole
 * 10. WorkflowEditor
 * 11. BrainstormWorkbench
 * 12. (One pending from previous work)
 */

export interface ProjectionFacadeRequest {
  facadeId: string;
  tenantId: string;
  userId: string;
  context: Record<string, any>;
  canonicalData: Record<string, any>;
}

export interface ProjectedData {
  facadeId: string;
  role: string;
  industry?: string;
  data: Record<string, any>;
  metadata: {
    projectionTime: number;
    canonicalSource: string;
    version: string;
  };
}

/**
 * Facade resolver — maps facade ID to canonical data sources and projection logic
 */
export class ProjectionFacadeResolver {
  private facades = {
    // Access is projected, not denied: every role sees the facade, and the
    // transform reduces content by role (non-owners get critical alerts only).
    executive_dashboard: {
      label: "Executive Dashboard",
      sources: ["entity_360", "account_health", "renewal_forecast"],
      roleGated: ["owner", "admin", "manager", "member", "viewer"],
    },
    twin_interface: {
      label: "Twin Interface",
      sources: ["entity_360", "mcp_console"],
      roleGated: ["owner", "admin", "manager"],
    },
    // Viewers get the briefing with approvals projected away, not a denial.
    morning_context: {
      label: "Morning Context",
      sources: ["inbox", "account_health", "renewal_forecast"],
      roleGated: ["owner", "admin", "manager", "member", "viewer"],
    },
    entity_360: {
      label: "Entity 360",
      sources: ["spine"],
      roleGated: ["owner", "admin", "manager", "member", "viewer"],
    },
    governance_board: {
      label: "Governance Board",
      sources: ["pipeline"],
      roleGated: ["owner", "admin"],
    },
    inbox: {
      label: "Inbox",
      sources: ["signals", "proposals"],
      roleGated: ["owner", "admin", "manager", "member"],
    },
    account_health: {
      label: "Account Health",
      sources: ["spine", "pipeline"],
      roleGated: ["owner", "admin", "manager", "member", "viewer"],
    },
    renewal_forecast: {
      label: "Renewal Forecast",
      sources: ["spine"],
      roleGated: ["owner", "admin", "manager", "member"],
    },
    mcp_console: {
      label: "MCP Console",
      sources: ["mcp_connector"],
      roleGated: ["owner", "admin"],
    },
    workflow_editor: {
      label: "Workflow Editor",
      sources: ["workflow_service"],
      roleGated: ["owner", "admin"],
    },
    brainstorm_workbench: {
      label: "Brainstorm Workbench",
      sources: ["intelligence"],
      roleGated: ["owner", "admin", "manager"],
    },
  };

  /**
   * Get facade metadata
   */
  getFacade(facadeId: string) {
    return (this.facades as any)[facadeId];
  }

  /**
   * Get all available facades for a role
   */
  getFacadesForRole(role: string): string[] {
    return Object.entries(this.facades).reduce((acc, [id, config]: any) => {
      if (config.roleGated.includes(role)) {
        acc.push(id);
      }
      return acc;
    }, [] as string[]);
  }

  /**
   * Check if user has access to facade
   */
  canAccessFacade(facadeId: string, role: string): boolean {
    const facade = this.getFacade(facadeId);
    if (!facade) return false;
    return facade.roleGated.includes(role);
  }
}

/**
 * Projection engine — transforms canonical data through facades
 */
export class ProjectionEngine {
  constructor(private resolver: ProjectionFacadeResolver) {}

  /**
   * Project canonical data through a facade
   */
  async project(
    facadeId: string,
    canonicalData: Record<string, any>,
    context: PlatformContext,
    userRole: string
  ): Promise<ProjectedData> {
    // Check access control
    if (!this.resolver.canAccessFacade(facadeId, userRole)) {
      throw new Error(`User role "${userRole}" cannot access facade "${facadeId}"`);
    }

    const facade = this.resolver.getFacade(facadeId);
    if (!facade) {
      throw new Error(`Facade not found: ${facadeId}`);
    }

    // Transform canonical data based on facade rules
    const projected = this.transformData(
      facadeId,
      canonicalData,
      userRole,
      context.identity.tenantId
    );

    return {
      facadeId,
      role: userRole,
      data: projected,
      metadata: {
        projectionTime: Date.now(),
        canonicalSource: facade.sources.join(","),
        version: "1.0.0",
      },
    };
  }

  /**
   * Transform canonical data based on facade
   */
  private transformData(
    facadeId: string,
    canonical: any,
    role?: string,
    _tenantId?: string
  ): Record<string, any> {
    const r = role || "owner";
    switch (facadeId) {
      case "executive_dashboard":
        return this.transformExecutiveDashboard(canonical, r);
      case "twin_interface":
        return this.transformTwinInterface(canonical, r);
      case "morning_context":
        return this.transformMorningContext(canonical, r);
      case "entity_360":
        return this.transformEntity360(canonical, r);
      case "governance_board":
        return this.transformGovernanceBoard(canonical, r);
      case "inbox":
        return this.transformInbox(canonical, r);
      case "account_health":
        return this.transformAccountHealth(canonical, r);
      case "renewal_forecast":
        return this.transformRenewalForecast(canonical, r);
      case "mcp_console":
        return this.transformMCPConsole(canonical, r);
      case "workflow_editor":
        return this.transformWorkflowEditor(canonical, r);
      case "brainstorm_workbench":
        return this.transformBrainstormWorkbench(canonical, r);
      default:
        return canonical;
    }
  }

  private transformExecutiveDashboard(data: any, role: string): any {
    // Show aggregates at high level for executives
    return {
      kpis: data.kpis || {},
      trends: data.trends || {},
      alerts:
        role === "owner" ? data.alerts : data.alerts?.filter((a: any) => a.severity === "critical"),
      recommendations: data.recommendations || [],
    };
  }

  private transformTwinInterface(data: any, _role: string): any {
    // Show AI-driven insights and actions
    return {
      insights: data.insights || [],
      actions: data.actions || [],
      signals: data.signals || [],
      context: data.context || {},
    };
  }

  private transformMorningContext(data: any, role: string): any {
    // Daily briefing personalized to role
    return {
      greeting: "Good morning",
      topPriorities: data.priorities?.slice(0, 5) || [],
      pendingApprovals: role === "viewer" ? [] : data.approvals || [],
      signals: data.signals?.slice(0, 3) || [],
      nextMeeting: data.calendar?.[0] || null,
    };
  }

  private transformEntity360(data: any, role: string): any {
    // Single entity view with role-based visibility
    const entity = data.entity || {};
    return {
      ...entity,
      privateFields: role === "owner" || role === "admin" ? entity.privateFields : undefined,
      history: role === "owner" ? entity.history : entity.history?.slice(-10),
    };
  }

  private transformGovernanceBoard(data: any, _role: string): any {
    // Approval board for workflows
    return {
      pending: data.pending || [],
      approved: data.approved || [],
      rejected: data.rejected || [],
      userApprovalsCount: data.userApprovalsCount || 0,
    };
  }

  private transformInbox(data: any, role: string): any {
    // Personal inbox filtered by role
    return {
      signals: data.signals || [],
      proposals: role === "viewer" ? [] : data.proposals || [],
      approvals: role === "owner" || role === "admin" ? data.approvals || [] : [],
      count: {
        unread: data.unreadCount || 0,
        pending: data.pendingCount || 0,
      },
    };
  }

  private transformAccountHealth(data: any, role: string): any {
    // Health metrics with role visibility
    return {
      score: data.score || 0,
      trend: data.trend || "stable",
      metrics: data.metrics || {},
      risks:
        role === "viewer"
          ? data.risks?.filter((r: any) => r.severity === "critical")
          : data.risks || [],
      recommendations: data.recommendations || [],
    };
  }

  private transformRenewalForecast(data: any, _role: string): any {
    // Renewal pipeline forecasting
    return {
      byQuarter: data.byQuarter || {},
      atRisk: data.atRisk || [],
      expanded: data.expanded || [],
      forecast: data.forecast || {},
    };
  }

  private transformMCPConsole(data: any, role: string): any {
    // MCP tool management interface
    return {
      tools: data.tools || [],
      status: data.status || {},
      logs: role === "owner" || role === "admin" ? data.logs || [] : [],
    };
  }

  private transformWorkflowEditor(data: any, _role: string): any {
    // Workflow creation and editing
    return {
      templates: data.templates || [],
      userWorkflows: data.userWorkflows || [],
      sharedWorkflows: data.sharedWorkflows || [],
      canvas: data.canvas || {},
    };
  }

  private transformBrainstormWorkbench(data: any, _role: string): any {
    // AI brainstorming interface
    return {
      ideas: data.ideas || [],
      conversations: data.conversations || [],
      projects: data.projects || [],
      context: data.context || {},
    };
  }
}

/**
 * Middleware to add projection capability
 */
export async function projectionMiddleware(
  request: Request,
  context: PlatformContext
): Promise<Response | null> {
  const url = new URL(request.url);

  // Check if this is a projection request
  const projectionMatch = url.pathname.match(/^\/api\/v1\/projections\/([^/]+)$/);
  if (!projectionMatch) {
    return null;
  }

  const facadeId = projectionMatch[1];

  try {
    const resolver = new ProjectionFacadeResolver();
    const engine = new ProjectionEngine(resolver);

    // Get request body
    const body = (await request.json()) as Record<string, any>;
    const data = body.data ?? {};
    const role = (body.role as string | undefined) || "owner";
    const industry = body.industry as string | undefined;

    // Project the data
    const projected = await engine.project(facadeId, data, context, role);

    return new Response(JSON.stringify(projected), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error("[projection] Error:", err);
    return new Response(
      JSON.stringify({
        error: "Projection failed",
        details: String(err),
      }),
      { status: 400, headers: { "Content-Type": "application/json" } }
    );
  }
}
