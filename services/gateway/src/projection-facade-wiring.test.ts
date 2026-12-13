/**
 * Projection Engine Facade Tests
 *
 * Test the 12 facades and their role-based data transformations
 */

/// <reference types="vitest" />
import { describe, it, expect, beforeEach } from "vitest";
import {
  ProjectionFacadeResolver,
  ProjectionEngine,
  projectionMiddleware,
} from "./projection-facade-wiring";
import type { PlatformContext } from "@spineworkspace/sdk/contracts";

describe("ProjectionFacadeResolver", () => {
  let resolver: ProjectionFacadeResolver;

  beforeEach(() => {
    resolver = new ProjectionFacadeResolver();
  });

  it("should resolve all 12 facades", () => {
    const facades = [
      "executive_dashboard",
      "twin_interface",
      "morning_context",
      "entity_360",
      "governance_board",
      "inbox",
      "account_health",
      "renewal_forecast",
      "mcp_console",
      "workflow_editor",
      "brainstorm_workbench",
    ];

    facades.forEach((facadeId) => {
      const facade = resolver.getFacade(facadeId);
      expect(facade).toBeDefined();
      expect(facade.label).toBeDefined();
      expect(facade.roleGated).toBeDefined();
      expect(Array.isArray(facade.roleGated)).toBe(true);
    });
  });

  it("should restrict executives to specific facades", () => {
    const facades = resolver.getFacadesForRole("owner");
    expect(facades).toContain("executive_dashboard");
    expect(facades).toContain("mcp_console");
  });

  it("should allow managers access to operational facades", () => {
    const facades = resolver.getFacadesForRole("manager");
    expect(facades).toContain("morning_context");
    expect(facades).toContain("inbox");
    expect(facades).not.toContain("mcp_console");
  });

  it("should allow viewers access to read-only facades", () => {
    const facades = resolver.getFacadesForRole("viewer");
    expect(facades).toContain("entity_360");
    expect(facades).toContain("account_health");
    expect(facades).not.toContain("governance_board");
  });

  it("should prevent viewers from accessing admin facades", () => {
    const canAccess = resolver.canAccessFacade("mcp_console", "viewer");
    expect(canAccess).toBe(false);
  });

  it("should allow owners to access all facades", () => {
    const allFacades = [
      "executive_dashboard",
      "twin_interface",
      "morning_context",
      "entity_360",
      "governance_board",
      "inbox",
      "account_health",
      "renewal_forecast",
      "mcp_console",
      "workflow_editor",
      "brainstorm_workbench",
    ];

    allFacades.forEach((facadeId) => {
      const canAccess = resolver.canAccessFacade(facadeId, "owner");
      expect(canAccess).toBe(true);
    });
  });
});

describe("ProjectionEngine", () => {
  let engine: ProjectionEngine;
  let resolver: ProjectionFacadeResolver;

  const mockContext: PlatformContext = {
    identity: {
      userId: "user-123",
      organizationId: "org-456",
      tenantId: "tenant-789",
    },
    request: {
      id: "req-123",
      timestamp: Date.now(),
      version: "1.0",
    },
  };

  beforeEach(() => {
    resolver = new ProjectionFacadeResolver();
    engine = new ProjectionEngine(resolver);
  });

  it("should transform executive dashboard data", async () => {
    const canonical = {
      kpis: { arr: 1000000, mrr: 83333 },
      trends: { growth: 0.15 },
      alerts: [
        { id: "1", severity: "critical", message: "Churn risk" },
        { id: "2", severity: "warning", message: "Low activity" },
      ],
      recommendations: [{ id: "r1", action: "Increase engagement" }],
    };

    const projected = await engine.project("executive_dashboard", canonical, mockContext, "owner");

    expect(projected.facadeId).toBe("executive_dashboard");
    expect(projected.data.kpis).toBeDefined();
    expect(projected.data.alerts).toBeDefined();
  });

  it("should filter alerts based on viewer role", async () => {
    const canonical = {
      alerts: [
        { severity: "critical", message: "Critical issue" },
        { severity: "warning", message: "Warning" },
      ],
    };

    const projected = await engine.project("executive_dashboard", canonical, mockContext, "viewer");

    // Viewer should only see critical alerts
    expect(projected.data.alerts?.length).toBeLessThan(2);
  });

  it("should project morning context for managers", async () => {
    const canonical = {
      priorities: [
        { id: "1", title: "Priority 1" },
        { id: "2", title: "Priority 2" },
      ],
      approvals: [{ id: "a1", status: "pending" }],
      signals: [{ id: "s1" }, { id: "s2" }, { id: "s3" }],
    };

    const projected = await engine.project("morning_context", canonical, mockContext, "manager");

    expect(projected.data.greeting).toBe("Good morning");
    expect(projected.data.topPriorities).toBeDefined();
    expect(projected.data.pendingApprovals).toBeDefined();
  });

  it("should hide approvals from viewers", async () => {
    const canonical = {
      priorities: [],
      approvals: [{ id: "a1" }],
      signals: [],
    };

    const projected = await engine.project("morning_context", canonical, mockContext, "viewer");

    expect(projected.data.pendingApprovals?.length || 0).toBe(0);
  });

  it("should project entity 360 with role visibility", async () => {
    const canonical = {
      entity: {
        id: "entity-1",
        name: "Acme Corp",
        publicFields: { industry: "SaaS" },
        privateFields: { taxId: "12345", bankAccount: "secret" },
        history: Array(20).fill({ action: "update" }),
      },
    };

    const ownerProjected = await engine.project("entity_360", canonical, mockContext, "owner");

    expect(ownerProjected.data.privateFields).toBeDefined();
    expect(ownerProjected.data.history?.length).toBe(20);

    const viewerProjected = await engine.project("entity_360", canonical, mockContext, "viewer");

    expect(viewerProjected.data.privateFields).toBeUndefined();
    expect(viewerProjected.data.history?.length).toBeLessThan(20);
  });

  it("should project account health with role-based risk visibility", async () => {
    const canonical = {
      score: 72,
      trend: "declining",
      metrics: { nps: 45, churn_risk: 0.3 },
      risks: [
        { id: "1", severity: "critical", message: "Churn risk" },
        { id: "2", severity: "warning", message: "Low activity" },
      ],
    };

    const projected = await engine.project("account_health", canonical, mockContext, "viewer");

    // Viewer should only see critical risks
    expect(projected.data.risks?.length).toBe(1);
    expect(projected.data.risks?.[0].severity).toBe("critical");
  });

  it("should prevent access to restricted facades", async () => {
    const canonical = { data: "test" };

    try {
      await engine.project("mcp_console", canonical, mockContext, "viewer");
      expect.fail("Should have thrown an error");
    } catch (err: any) {
      expect(err.message).toContain("cannot access facade");
    }
  });

  it("should include projection metadata", async () => {
    const canonical = { test: "data" };

    const projected = await engine.project("entity_360", canonical, mockContext, "owner");

    expect(projected.metadata).toBeDefined();
    expect(projected.metadata.projectionTime).toBeGreaterThan(0);
    expect(projected.metadata.canonicalSource).toBeDefined();
    expect(projected.metadata.version).toBe("1.0.0");
  });
});

describe("Projection Middleware", () => {
  it("should handle projection requests", async () => {
    const context: PlatformContext = {
      identity: {
        userId: "user-123",
        organizationId: "org-456",
        tenantId: "tenant-789",
      },
      request: {
        id: "req-123",
        timestamp: Date.now(),
        version: "1.0",
      },
    };

    const request = new Request("http://localhost/api/v1/projections/entity_360", {
      method: "POST",
      body: JSON.stringify({
        data: { entity: { id: "1", name: "Test" } },
        role: "owner",
      }),
    });

    const response = await projectionMiddleware(request, context);

    expect(response).toBeDefined();
    expect(response?.status).toBe(200);

    const data = (await response?.json()) as any;
    expect(data.facadeId).toBe("entity_360");
  });

  it("should pass through non-projection requests", async () => {
    const context: PlatformContext = {
      identity: {
        userId: "user-123",
        organizationId: "org-456",
        tenantId: "tenant-789",
      },
      request: {
        id: "req-123",
        timestamp: Date.now(),
        version: "1.0",
      },
    };

    const request = new Request("http://localhost/api/v1/other");

    const response = await projectionMiddleware(request, context);

    expect(response).toBeNull();
  });

  it("should return 400 for invalid facade requests", async () => {
    const context: PlatformContext = {
      identity: {
        userId: "user-123",
        organizationId: "org-456",
        tenantId: "tenant-789",
      },
      request: {
        id: "req-123",
        timestamp: Date.now(),
        version: "1.0",
      },
    };

    const request = new Request("http://localhost/api/v1/projections/invalid_facade", {
      method: "POST",
      body: JSON.stringify({
        data: { test: "data" },
        role: "viewer",
      }),
    });

    const response = await projectionMiddleware(request, context);

    expect(response?.status).toBe(400);
  });
});
