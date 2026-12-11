/**
 * WorkbenchProjection Mapper tests — freeze the contract relationship.
 *
 * These tests prove that every WorkbenchProjection is deterministically derived
 * from a SharedWorkbench (internal runtime/composition model). The two contracts
 * do not evolve independently — this mapping test is the guard.
 *
 *   internal model (SharedWorkbench)
 *   → mapToWorkbenchProjection (redaction layer)
 *   → WorkbenchProjection (browser-safe, versioned, user-facing)
 *   → browser
 */

import { describe, it, expect } from "vitest";
import { mapToWorkbenchProjection } from "./workbench-projection-mapper";
import type { SharedWorkbench } from "../types";

function makeWorkbench(overrides: Partial<SharedWorkbench> = {}): SharedWorkbench {
  return {
    workspace_id: "ws-acme",
    tenant_id: "tenant-acme",
    projection_id: "proj-cs",
    department: "account-success",
    domain: "customer",
    user: { user_id: "u1", name: "Sarah Chen", email: "sarah@iw.com", role: "csm" },
    profile: {
      status: "ready",
      projectionId: "proj-cs" as any,
      dimensions: {
        tenantId: "tenant-acme",
        workspaceId: "ws-acme",
        principalId: "u1",
        hostname: "app.spineworkspace.com",
        roleIds: ["csm"],
        departmentIds: ["account-success"],
        industryId: "saas",
        activeEntityId: null,
        activeWorkId: null,
        policySnapshotId: "pol-1",
      },
      navigation: { common: [], work: [], ecosystem: [], platform: [] },
      selectedView: null,
      fieldVisibility: [],
      contextLimits: {} as any,
      capabilities: [],
      skills: [],
      agents: [],
      workflows: [],
      pipelines: [],
      interactionPolicy: {} as any,
    } as any,
    entities: {
      account: [
        {
          id: "acme-corp",
          entity_type: "account",
          name: "Acme Corporation",
          status: "Active",
          health_score: 52,
          arr: 480000,
          metadata: {},
          tenant_id: "tenant-acme",
          created_at: "2025-01-15T00:00:00Z",
          updated_at: "2026-09-15T00:00:00Z",
        },
      ],
    },
    relationships: [],
    timeline: [],
    tasks: [
      {
        id: "task-1",
        entity_type: "work",
        name: "Renewal recovery plan",
        status: "In Progress",
        metadata: { owner: "Priya Patel", signal_id: "sig-001" },
        assignee: "Priya Patel",
        due_date: "2026-09-19",
        tenant_id: "tenant-acme",
        created_at: "2026-09-10T00:00:00Z",
        updated_at: "2026-09-15T00:00:00Z",
      },
    ],
    memory: [],
    knowledge: {
      topic_summaries: [
        {
          id: "topic-1",
          topic: "Renewal readiness",
          summary: "Renewal due in 45 days, health declining.",
          confidence: 0.8,
          source_entities: ["acme-corp"],
          related_topics: [],
          last_updated: "2026-09-15T00:00:00Z",
          conversation_count: 3,
        },
      ],
      learnings: [],
      recent_conversations: [],
      embeddings_available: false,
    },
    signals: [
      {
        id: "sig-001",
        entity_id: "acme-corp",
        entity_type: "account",
        category: "risk",
        severity: "high",
        title: "Health score dropped 8 points",
        description: "Engagement frequency fell below cadence target.",
        source: "spine",
        timestamp: "2026-09-14T10:00:00Z",
        metadata: { kpi_id: "engagement_cadence", work_id: "task-1" },
        read: false,
      },
    ],
    business_objectives: [],
    business_goals: [],
    business_kpis: [
      {
        kpi_id: "engagement_cadence",
        name: "Engagement Cadence Adherence",
        current_value: 0.6,
        target_value: 1.0,
        unit: "ratio",
        business_question: "Are we engaging on schedule?",
      } as any,
    ],
    current_priorities: ["renewals"],
    capabilities: [
      {
        id: "cap-escalate",
        name: "Escalate to sponsor",
        description: "Escalate account to executive sponsor",
        category: "communication",
        status: "available",
        required_connectors: ["salesforce"],
        connected_connectors: ["salesforce"],
      },
    ],
    governance: [],
    actions: [
      {
        id: "act-escalate",
        capability_id: "cap-escalate",
        label: "Escalate to sponsor",
        description: "Escalate to executive sponsor",
        type: "button",
        requires_approval: true,
      },
    ],
    twinContext: {
      department: "account-success",
      domain: "customer",
      entities: [],
      relationships: [],
      signals: [],
      memory: [],
      knowledge: {
        topic_summaries: [],
        learnings: [],
        recent_conversations: [],
        embeddings_available: false,
      },
      recent_proposals: [
        {
          id: "prop-001",
          type: "action",
          title: "Escalate and schedule renewal QBR",
          description: "Prepared recovery plan",
          status: "pending",
          created_by: "twin",
          created_at: "2026-09-14T14:00:00Z",
          metadata: { work_id: "task-1" },
        },
      ],
      active_capabilities: [],
      governance_summary: [],
      business_objectives: [],
      business_goals: [],
      business_kpis: [],
      current_priorities: [],
    },
    readiness: {
      department: "account-success",
      overall_score: 0.9,
      overall_state: "live",
      buckets: [
        {
          capability: "crm.account.read",
          state: "live",
          score: 0.9,
          coverage: 1,
          completeness: 0.9,
          freshness: 0.95,
          confidence: 0.9,
          blockers: [],
        },
        {
          capability: "product.usage.read",
          state: "adding",
          score: 0.3,
          coverage: 0.3,
          completeness: 0.4,
          freshness: 0.4,
          confidence: 0.5,
          blockers: ["Product usage source not connected"],
        },
      ],
      calculated_at: "2026-09-15T00:00:00Z",
    },
    provenance: {
      spine_read_at: "2026-09-15T00:00:00Z",
      knowledge_read_at: "2026-09-15T00:00:00Z",
      signals_read_at: "2026-09-15T00:00:00Z",
      composed_at: "2026-09-15T00:00:00Z",
      projection_version: "v1",
      source_tenants: ["tenant-acme"],
      entity_counts: { account: 1 },
      signal_counts: { risk: 1 },
      knowledge_topics: 1,
      compose_duration_ms: 12,
      cache_hits: [],
      cache_misses: [],
    },
    composed_at: "2026-09-15T00:00:00Z",
    composed_by: "projection-engine",
    projection_version: "v1",
    ...overrides,
  } as SharedWorkbench;
}

describe("mapToWorkbenchProjection — internal model → browser DTO", () => {
  it("produces a valid WorkbenchProjection shape", () => {
    const p = mapToWorkbenchProjection(makeWorkbench(), {
      route: { entityRef: "acme-corp" },
    });

    expect(p.projectionVersion).toBe("v1");
    expect(p.workspace.id).toBe("ws-acme");
    expect(p.workspace.role).toBe("csm");
    expect(p.workspace.department).toBe("account-success");
    expect(p.workspace.industry).toBe("saas");
    expect(p.route.kind).toBe("account");
    expect(p.route.entityRef).toBe("acme-corp");
  });

  it("resolves context freshness and coverage from readiness", () => {
    const p = mapToWorkbenchProjection(makeWorkbench());
    expect(p.context.freshness).toBe("current");
    expect(p.context.coverage).toHaveLength(2);

    const productUsage = p.context.coverage.find((c) => c.domain === "product.usage.read");
    expect(productUsage).toBeDefined();
    expect(productUsage!.coverage).toBe("partially_met");
    expect(productUsage!.message).toContain("not connected");
  });

  it("maps account industry, owner, and renewal window from the entity", () => {
    const wb = makeWorkbench();
    wb.entities.account = [
      {
        ...wb.entities.account![0],
        metadata: { industry: "Telecom", owner: "Priya Patel", days_to_renewal: 42 },
      },
    ];
    const p = mapToWorkbenchProjection(wb);
    expect(p.entities[0]?.displayName).toBe("Acme Corporation");
    expect(p.entities[0]?.fields).toMatchObject({
      industry: "Telecom",
      owner: "Priya Patel",
      daysToRenewal: 42,
    });
  });

  it("maps KPIs to KPIViewModel with status and explanation", () => {
    const p = mapToWorkbenchProjection(makeWorkbench());
    expect(p.kpis).toHaveLength(1);
    const kpi = p.kpis[0];
    expect(kpi.kpiId).toBe("engagement_cadence");
    expect(kpi.status).toBe("critical"); // 0.6/1.0 ratio < 0.7 at-risk threshold
    expect(kpi.explanation).toBe("Are we engaging on schedule?");
  });

  it("maps signals to SignalCard with linked KPI and Work", () => {
    const p = mapToWorkbenchProjection(makeWorkbench());
    expect(p.signals).toHaveLength(1);
    expect(p.signals[0].signalId).toBe("sig-001");
    expect(p.signals[0].linkedKpi).toBe("engagement_cadence");
    expect(p.signals[0].linkedWorkRef).toBe("task-1");
  });

  it("maps tasks to WorkViewModel with owner and related signal", () => {
    const p = mapToWorkbenchProjection(makeWorkbench());
    expect(p.work).toHaveLength(1);
    expect(p.work[0].owner).toBe("Priya Patel");
    expect(p.work[0].relatedSignalRef).toBe("sig-001");
  });

  it("maps actions to ActionViewModel with permission and lifecycle posture", () => {
    const p = mapToWorkbenchProjection(makeWorkbench());
    expect(p.actions).toHaveLength(1);
    expect(p.actions[0].permitted).toBe(true);
    expect(p.actions[0].lifecycleState).toBe("proposed");
  });

  it("denies action when no authorized capability exists", () => {
    const wb = makeWorkbench();
    wb.actions = [
      {
        id: "act-x",
        capability_id: "cap-missing",
        label: "X",
        description: "",
        type: "button",
        requires_approval: false,
      },
    ];
    const p = mapToWorkbenchProjection(wb);
    expect(p.actions[0].permitted).toBe(false);
    expect(p.actions[0].restrictionReason).toBeTruthy();
  });

  it("maps proposals to ApprovalCard and Twin recommendation", () => {
    const p = mapToWorkbenchProjection(makeWorkbench());
    expect(p.approvals).toHaveLength(1);
    expect(p.approvals[0].status).toBe("pending");
    expect(p.twin.recommendationReady).toBe(true);
    expect(p.twin.preparedWorkRef).toBe("task-1");
  });

  it("maps canonical KPI signal metadata — lifecycle, coverage, linked Work", () => {
    const wb = makeWorkbench();
    wb.signals = [
      {
        id: "tenant-acme:account:acme-corp:acct.escalation_exposure:1.0.0",
        entity_id: "acme-corp",
        entity_type: "account",
        category: "kpi_condition",
        severity: "critical",
        title: "Open escalation exposure",
        description: "2 open case(s) meet the escalation threshold.",
        source: "canonical-kpi",
        timestamp: "2026-09-15T11:00:00Z",
        read: false,
        metadata: {
          kpi_id: "acct.escalation_exposure",
          lifecycle: "active",
          coverage: "met",
          quality: "current",
          confidence: 0.9,
          source_freshness: { support: "2026-09-15T08:00:00Z" },
          evidence: ["ticket_1"],
          valid_until: "2026-09-16T12:00:00Z",
          work: {
            work_id: "signal-work:tenant-acme:sig:assign_escalation_owner",
            title: "Assign escalation owner",
            status: "active",
            priority: "critical",
            owner_id: "priya",
            verification_state: "pending",
            reconciliation_state: "pending",
            chain_state: "work_created",
          },
        },
      },
    ];
    const p = mapToWorkbenchProjection(wb);
    const card = p.signals[0];
    expect(card.lifecycle).toBe("active");
    expect(card.coverage).toBe("met");
    expect(card.quality).toBe("current");
    expect(card.confidence).toBe(0.9);
    expect(card.linkedKpi).toBe("acct.escalation_exposure");
    expect(card.evidenceRefs).toEqual(["ticket_1"]);
    expect(card.linkedWork?.workId).toBe("signal-work:tenant-acme:sig:assign_escalation_owner");
    expect(card.linkedWork?.ownerId).toBe("priya");
    expect(card.linkedWork?.verificationState).toBe("pending");
  });

  it("is deterministic — same input produces identical output", () => {
    const wb = makeWorkbench();
    const a = mapToWorkbenchProjection(wb);
    const b = mapToWorkbenchProjection(wb);
    expect(a).toEqual(b);
  });

  it("sets projectionCoverage and gates entity synthesis for account-360", () => {
    const wb = makeWorkbench({
      capabilities: [
        {
          id: "crm.account.read",
          name: "CRM read",
          description: "",
          category: "crm",
          status: "available",
          required_connectors: [],
          connected_connectors: ["hubspot"],
        },
      ],
    });
    const p = mapToWorkbenchProjection(wb, { route: { viewId: "account-360", entityRef: "acme-corp" } });
    expect(p.context.projectionCoverage?.displayLabel).toBe("Account Overview");
    expect(p.context.projectionCoverage?.claimSubstantiated).toBe(false);
    expect(p.context.entitySynthesis?.storyReady).toBe(false);
  });
});
