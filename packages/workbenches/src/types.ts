/**
 * @spineworkspace/workbenches — Domain Workbench Definition Types
 *
 * Declarative contracts that describe what each domain looks like.
 * These are data definitions, not React components.
 */
import type { ProjectionId, ProjectionViewKind } from "@spineworkspace/workbench-config";

export type { ProjectionId, ProjectionViewKind };

export interface DomainColor {
  hex: string;
  cssVar: string;
}

export interface DomainManifest {
  id: ProjectionId;
  title: string;
  subdomain: string;
  icon: string;
  color: DomainColor;
  canonicalDepartmentKey: string;
  internal?: boolean;
  description: string;
}

export interface ViewDefinition {
  id: string;
  label: string;
  path: string;
  kind: ProjectionViewKind;
  entity: string;
  description: string;
  componentRef: string;
  componentExport: string;
  importPath: string;
  fields?: any[];
  requiredPermissions?: string[];
  requiredEntitlements?: string[];
  requiredCapabilities?: string[];
  roleRules?: string[];
  departmentRules?: string[];
  industryRules?: string[];
  contextRequirement?: any;
}

export interface EntityDefinition {
  type: string;
  label: string;
  pluralLabel: string;
  primaryField: string;
  statusField?: string;
  ownerField?: string;
  fields: EntityFieldDefinition[];
}

export interface EntityFieldDefinition {
  id: string;
  label: string;
  type: "string" | "number" | "date" | "boolean" | "currency" | "enum" | "reference";
  enumValues?: string[];
  referenceEntity?: string;
}

export interface KPIDefinition {
  id: string;
  label: string;
  unit: "currency" | "percentage" | "count" | "duration" | "ratio";
  format?: string;
  source: string;
  trendDirection: "up_is_good" | "down_is_good" | "neutral";
  thresholds?: {
    warning?: number;
    critical?: number;
  };
}

export type SignalSeverity = "critical" | "high" | "medium" | "low" | "info";

export interface SignalDefinition {
  id: string;
  label: string;
  severity: SignalSeverity;
  source: string;
  description: string;
  autoTriage?: boolean;
}

export interface CapabilityRef {
  id: string;
  label: string;
  description: string;
  plane: "tool" | "cognitive";
  governancePolicy: "allowed" | "approval_required" | "denied";
  providerBinding?: string;
}

export interface RoleBinding {
  roleId: string;
  label: string;
  permissions: string[];
  defaultViews: string[];
}

export interface TwinProfile {
  id: string;
  label: string;
  description: string;
  model: string;
  autonomy: "autonomous" | "supervised";
  skills: string[];
}

export interface WorkflowDefinition {
  id: string;
  label: string;
  description: string;
  trigger: "manual" | "signal" | "schedule" | "event";
  capabilityRef?: string;
  executableBindingRef?: string;
  requiredPermissions?: string[];
  requiredEntitlements?: string[];
  governancePolicy: "allowed" | "approval_required";
}

export interface IndustryBinding {
  industryId: string;
  label: string;
  kpiOverrides?: Partial<KPIDefinition>[];
  entityOverrides?: Partial<EntityDefinition>[];
}

export interface DomainWorkbenchDefinition {
  manifest: DomainManifest;
  views: ViewDefinition[];
  entities: EntityDefinition[];
  kpis: KPIDefinition[];
  signals: SignalDefinition[];
  capabilities: CapabilityRef[];
  roles: RoleBinding[];
  twins: TwinProfile[];
  workflows: WorkflowDefinition[];
  industries?: IndustryBinding[];
}

export interface DomainRegistry {
  domains: Record<ProjectionId, DomainWorkbenchDefinition>;
  resolve(projectionId: ProjectionId): DomainWorkbenchDefinition | null;
  listDomains(): DomainManifest[];
}
