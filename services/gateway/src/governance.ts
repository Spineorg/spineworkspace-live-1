/**
 * Governance Framework
 *
 * Enforces compliance, audit trails, and control mechanisms across the system.
 *
 * Components:
 * 1. Audit Logger - tracks all state changes
 * 2. Compliance Checker - validates against policies
 * 3. Change Manager - approval workflows
 * 4. Data Lineage - track data provenance
 */

import { z } from "zod";

// ============================================================================
// AUDIT LOGGING
// ============================================================================

export const AuditEventSchema = z.object({
  id: z.string().uuid(),
  tenantId: z.string().optional(),
  timestamp: z.date(),
  actor: z.object({
    userId: z.string(),
    role: z.string(),
    email: z.string().email(),
  }),
  action: z.enum([
    "auth_login",
    "auth_logout",
    "onboarding_start",
    "onboarding_complete",
    "role_change",
    "connector_enabled",
    "connector_disabled",
    "spine_data_sync",
    "ai_chat_message",
    "memory_captured",
    "memory_promoted",
    "permission_denied",
    "data_accessed",
    "data_modified",
    "data_deleted",
    "backup_created",
    "backup_restored",
    "approval_requested",
    "approval_granted",
    "approval_denied",
  ]),
  resource: z.object({
    type: z.string(),
    id: z.string(),
    name: z.string().optional(),
  }),
  details: z.record(z.string(), z.any()),
  result: z.enum(["success", "failure", "partial"]),
  errorMessage: z.string().optional(),
  ipAddress: z.union([z.ipv4(), z.ipv6()]).optional(),
  userAgent: z.string().optional(),
});

export type AuditEvent = z.infer<typeof AuditEventSchema>;

export class AuditLogger {
  private events: AuditEvent[] = [];

  constructor(private db?: D1Database) {}

  async log(event: Omit<AuditEvent, "id" | "timestamp">): Promise<AuditEvent> {
    const auditEvent: AuditEvent = {
      ...event,
      id: crypto.randomUUID(),
      timestamp: new Date(),
    };

    this.events.push(auditEvent);

    if (this.db) {
      try {
        await this.db
          .prepare(
            `INSERT INTO audit_logs (id, tenant_id, actor_id, actor_type, action, entity_type, entity_id, metadata, created_at)
             VALUES (?, ?, ?, 'user', ?, ?, ?, ?, ?)`
          )
          .bind(
            auditEvent.id,
            auditEvent.tenantId || (auditEvent.details as any)?.tenantId || "default",
            auditEvent.actor.userId,
            auditEvent.action,
            auditEvent.resource.type,
            auditEvent.resource.id,
            JSON.stringify(auditEvent.details || {}),
            auditEvent.timestamp.toISOString()
          )
          .run();
      } catch (err) {
        console.warn("[governance] Failed to write audit log to D1:", err);
      }
    }

    console.log("[governance] Audit event logged:", auditEvent.action);

    return auditEvent;
  }

  async getAuditTrail(filters: {
    userId?: string;
    action?: string;
    resourceType?: string;
    startDate?: Date;
    endDate?: Date;
  }): Promise<AuditEvent[]> {
    return this.events.filter((e) => {
      if (filters.userId && e.actor.userId !== filters.userId) return false;
      if (filters.action && e.action !== filters.action) return false;
      if (filters.resourceType && e.resource.type !== filters.resourceType) return false;
      if (filters.startDate && e.timestamp < filters.startDate) return false;
      if (filters.endDate && e.timestamp > filters.endDate) return false;
      return true;
    });
  }

  async exportAuditLog(format: "json" | "csv" = "json"): Promise<string> {
    if (format === "csv") {
      const headers = ["timestamp", "actor_id", "action", "resource_type", "result", "error"];
      const rows = this.events.map((e) => [
        e.timestamp.toISOString(),
        e.actor.userId,
        e.action,
        e.resource.type,
        e.result,
        e.errorMessage || "",
      ]);
      return [headers, ...rows].map((row) => row.join(",")).join("\n");
    }
    return JSON.stringify(this.events, null, 2);
  }
}

// ============================================================================
// COMPLIANCE CHECKING
// ============================================================================

export const ComplianceRuleSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  framework: z.enum(["gdpr", "ccpa", "hipaa", "soc2", "custom"]),
  rule: z.string(), // e.g., "all_data_access_requires_audit_log"
  severity: z.enum(["critical", "high", "medium", "low"]),
  enabled: z.boolean(),
});

export type ComplianceRule = z.infer<typeof ComplianceRuleSchema>;

export class ComplianceChecker {
  private rules: ComplianceRule[] = [];

  constructor() {
    this.initializeDefaultRules();
  }

  private initializeDefaultRules() {
    this.rules = [
      {
        id: "rule_001",
        name: "Data Access Audit",
        description: "All data access must be logged",
        framework: "gdpr",
        rule: "data_access_requires_audit",
        severity: "critical",
        enabled: true,
      },
      {
        id: "rule_002",
        name: "User Consent",
        description: "Data use requires explicit user consent",
        framework: "gdpr",
        rule: "user_consent_required",
        severity: "critical",
        enabled: true,
      },
      {
        id: "rule_003",
        name: "Data Retention",
        description: "Data retention must comply with policy",
        framework: "custom",
        rule: "retention_policy_enforced",
        severity: "high",
        enabled: true,
      },
      {
        id: "rule_004",
        name: "Access Control",
        description: "Role-based access control required",
        framework: "soc2",
        rule: "rbac_enforced",
        severity: "critical",
        enabled: true,
      },
      {
        id: "rule_005",
        name: "Encryption",
        description: "All data at rest must be encrypted",
        framework: "hipaa",
        rule: "encryption_at_rest",
        severity: "critical",
        enabled: true,
      },
    ];
  }

  async checkCompliance(event: AuditEvent): Promise<{ compliant: boolean; violations: string[] }> {
    const violations: string[] = [];

    for (const rule of this.rules) {
      if (!rule.enabled) continue;

      // Simplified compliance checks
      if (rule.rule === "data_access_requires_audit" && event.action === "data_accessed") {
        if (!event.id) violations.push("Data access not logged");
      }

      if (rule.rule === "rbac_enforced" && event.action.includes("permission")) {
        if (!event.actor.role) violations.push("Role not verified");
      }
    }

    return {
      compliant: violations.length === 0,
      violations,
    };
  }

  async generateComplianceReport(framework: "gdpr" | "ccpa" | "hipaa" | "soc2"): Promise<{
    framework: string;
    timestamp: Date;
    totalRules: number;
    compliantRules: number;
    violations: string[];
  }> {
    const frameworkRules = this.rules.filter((r) => r.framework === framework);
    return {
      framework,
      timestamp: new Date(),
      totalRules: frameworkRules.length,
      compliantRules: frameworkRules.filter((r) => r.enabled).length,
      violations: [], // Would be populated from audit checks
    };
  }
}

// ============================================================================
// CHANGE MANAGEMENT
// ============================================================================

export const ChangeRequestSchema = z.object({
  id: z.string().uuid(),
  title: z.string(),
  description: z.string(),
  type: z.enum(["feature", "bugfix", "hotfix", "security", "config", "schema"]),
  requestedBy: z.object({
    userId: z.string(),
    email: z.string().email(),
  }),
  createdAt: z.date(),
  status: z.enum(["draft", "submitted", "approved", "rejected", "deployed"]),
  approvals: z.array(
    z.object({
      approverId: z.string(),
      status: z.enum(["pending", "approved", "rejected"]),
      comment: z.string().optional(),
      timestamp: z.date().optional(),
    })
  ),
  deployedAt: z.date().optional(),
  rollbackInfo: z
    .object({
      previousVersion: z.string(),
      rollbackProcedure: z.string(),
    })
    .optional(),
});

export type ChangeRequest = z.infer<typeof ChangeRequestSchema>;

export class ChangeManager {
  private changes: ChangeRequest[] = [];

  async requestChange(
    params: Omit<ChangeRequest, "id" | "createdAt" | "status" | "approvals" | "deployedAt">
  ): Promise<ChangeRequest> {
    const change: ChangeRequest = {
      ...params,
      id: crypto.randomUUID(),
      createdAt: new Date(),
      status: "submitted",
      approvals: [
        {
          approverId: "approver_1", // Would be determined by change type
          status: "pending",
        },
        {
          approverId: "approver_2",
          status: "pending",
        },
      ],
    };

    this.changes.push(change);
    console.log("[governance] Change request created:", change.id);

    return change;
  }

  async approveChange(
    changeId: string,
    approverId: string,
    comment?: string
  ): Promise<ChangeRequest | null> {
    const change = this.changes.find((c) => c.id === changeId);
    if (!change) return null;

    const approval = change.approvals.find((a) => a.approverId === approverId);
    if (approval) {
      approval.status = "approved";
      approval.comment = comment;
      approval.timestamp = new Date();
    }

    // Check if all approvals are done
    const allApproved = change.approvals.every((a) => a.status === "approved");
    if (allApproved) {
      change.status = "approved";
    }

    return change;
  }

  async deployChange(changeId: string): Promise<ChangeRequest | null> {
    const change = this.changes.find((c) => c.id === changeId);
    if (!change || change.status !== "approved") return null;

    change.status = "deployed";
    change.deployedAt = new Date();

    console.log("[governance] Change deployed:", changeId);
    return change;
  }

  async rollbackChange(changeId: string): Promise<boolean> {
    const change = this.changes.find((c) => c.id === changeId);
    if (!change || !change.rollbackInfo) return false;

    console.log("[governance] Rolling back change:", changeId);
    console.log("[governance] Rollback procedure:", change.rollbackInfo.rollbackProcedure);

    // TODO: Execute rollback procedure
    return true;
  }
}

// ============================================================================
// DATA LINEAGE TRACKING
// ============================================================================

export const DataLineageSchema = z.object({
  id: z.string().uuid(),
  sourceConnector: z.string(),
  destinationSpineTable: z.string(),
  fields: z.array(
    z.object({
      source: z.string(),
      destination: z.string(),
      transformation: z.string().optional(),
    })
  ),
  lastSync: z.date(),
  recordsProcessed: z.number(),
  recordsSuccessful: z.number(),
  recordsFailed: z.number(),
  dataQualityScore: z.number().min(0).max(1),
});

export type DataLineage = z.infer<typeof DataLineageSchema>;

export class DataLineageTracker {
  private lineages: Map<string, DataLineage> = new Map();

  async trackLineage(lineage: Omit<DataLineage, "id">): Promise<DataLineage> {
    const tracked: DataLineage = {
      ...lineage,
      id: crypto.randomUUID(),
    };

    const key = `${lineage.sourceConnector}_to_${lineage.destinationSpineTable}`;
    this.lineages.set(key, tracked);

    console.log("[governance] Lineage tracked:", key);
    return tracked;
  }

  async getDataProvenance(
    spineTable: string
  ): Promise<{ upstream: DataLineage[]; downstream: DataLineage[] }> {
    const upstream: DataLineage[] = [];
    const downstream: DataLineage[] = [];

    for (const lineage of this.lineages.values()) {
      if (lineage.destinationSpineTable === spineTable) upstream.push(lineage);
      if (lineage.sourceConnector === spineTable) downstream.push(lineage);
    }

    return { upstream, downstream };
  }

  async generateDataQualityReport(): Promise<{
    timestamp: Date;
    totalConnectors: number;
    averageQualityScore: number;
    failedSyncs: number;
    details: DataLineage[];
  }> {
    const lineages = Array.from(this.lineages.values());
    const totalQuality = lineages.reduce((sum, l) => sum + l.dataQualityScore, 0);

    return {
      timestamp: new Date(),
      totalConnectors: lineages.length,
      averageQualityScore: lineages.length > 0 ? totalQuality / lineages.length : 0,
      failedSyncs: lineages.filter((l) => l.recordsFailed > 0).length,
      details: lineages,
    };
  }
}

// ============================================================================
// GOVERNANCE ORCHESTRATOR
// ============================================================================

export class GovernanceOrchestrator {
  private auditLogger: AuditLogger;
  private complianceChecker: ComplianceChecker;
  private changeManager: ChangeManager;
  private dataLineageTracker: DataLineageTracker;

  constructor() {
    this.auditLogger = new AuditLogger();
    this.complianceChecker = new ComplianceChecker();
    this.changeManager = new ChangeManager();
    this.dataLineageTracker = new DataLineageTracker();
  }

  getAuditLogger(): AuditLogger {
    return this.auditLogger;
  }

  getComplianceChecker(): ComplianceChecker {
    return this.complianceChecker;
  }

  getChangeManager(): ChangeManager {
    return this.changeManager;
  }

  getDataLineageTracker(): DataLineageTracker {
    return this.dataLineageTracker;
  }

  async captureEvent(event: Omit<AuditEvent, "id" | "timestamp">): Promise<void> {
    // Log event
    const auditEvent = await this.auditLogger.log(event);

    // Check compliance
    const compliance = await this.complianceChecker.checkCompliance(auditEvent);
    if (!compliance.compliant) {
      console.warn("[governance] Compliance violations:", compliance.violations);
    }

    // Track if data-related
    if (event.action.includes("data")) {
      // Track data lineage if applicable
    }
  }
}

// Export singleton
export const governance = new GovernanceOrchestrator();
