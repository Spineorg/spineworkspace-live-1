export type ProjectionId =
  | "founderops"
  | "founder"
  | "sales"
  | "account-success"
  | "cs"
  | "technical-account-success"
  | "businessops"
  | "operations"
  | "finance"
  | "revops"
  | "marketing"
  | "content"
  | "service"
  | "productengineering"
  | "engineering"
  | "product"
  | "personal"
  | "humanresources"
  | "legal"
  | "support"
  | "ops"
  | "brandstore"
  | "orgmemory"
  | "book-of-records"
  | "business-intelligence"
  | "campaigns"
  | "knowledge-management";

export type ViewKind = "table" | "board" | "calendar" | "dashboard" | "canvas" | "feed";

export type DonorId =
  | "iw-spine-network-mcp"
  | "account-success-app"
  | "technical-account-success-app"
  | "business-intelligence-app"
  | "book-of-projects-app"
  | "branding-app"
  | "real-next-app"
  | "spineworkspace-live";

export interface DonorSource {
  donorId: DonorId;
  repo: string;
  sourcePath: string;
  sourceView?: string;
  mode: "direct" | "composed" | "derived";
}

export interface ViewMetricDefinition {
  id: string;
  label: string;
  format: "number" | "currency" | "percent" | "duration" | "score";
  emphasis?: "positive" | "neutral" | "attention";
}

export interface ViewFieldDefinition {
  id: string;
  label: string;
  type: "text" | "status" | "owner" | "date" | "number" | "score" | "currency" | "percent";
}

export interface ViewActionDefinition {
  id: string;
  label: string;
  intent?: "primary" | "secondary" | "danger";
  requiresApproval?: boolean;
}

export interface CanvasBlockDefinition {
  id: string;
  type:
    | "metric"
    | "chart"
    | "table"
    | "timeline"
    | "signals"
    | "notes"
    | "twin"
    | "business-context"
    | "goal"
    | "kpi"
    | "work"
    | "entity"
    | "evidence"
    | "action";
  title: string;
  /** Semantic capabilities this block can invoke */
  capabilityIds?: readonly string[];
  /** Governed commands available from this block */
  governedCommands?: readonly string[];
  /** Entity refs this block operates on */
  refs?: readonly string[];
  /** Whether this block is read-only (no actions) */
  readOnly?: boolean;
}

export interface ViewManifest {
  id: string;
  label: string;
  path: string;
  icon: string;
  kind: ViewKind;
  entity: string;
  description: string;
  group?: string;
  source?: DonorSource;
  /** Source workbook row for a reviewed, activated read projection; never authority. */
  workbookSourceId?: string;
  metrics?: ViewMetricDefinition[];
  fields?: ViewFieldDefinition[];
  actions?: ViewActionDefinition[];
  signals?: string[];
  canvas?: CanvasBlockDefinition[];
}

export interface SkillManifest {
  id: string;
  label: string;
  capabilityRef: string;
  description: string;
}

export interface AgentBinding {
  id: string;
  label: string;
  capabilityRef: string;
  description: string;
}

export interface WorkflowBinding {
  id: string;
  label: string;
  trigger: "manual" | "signal" | "schedule" | "event";
  description: string;
}

export interface ContextAssembly {
  id: string;
  label: string;
  sources: string[];
  description: string;
}

export interface AIModelBinding {
  id: string;
  label: string;
  /**
   * Route profile this binding requests — OmniRoute resolves the concrete
   * model/provider (GATE-04: no literal model id outside the router).
   */
  routeProfile: string;
  purpose: string;
  description: string;
}

export interface ProjectionManifest {
  id: ProjectionId;
  host: string;
  name: string;
  description: string;
  icon: string;
  color: string;
  views: ViewManifest[];
  skills: SkillManifest[];
  agents: AgentBinding[];
  workflows: WorkflowBinding[];
  contextAssembly: ContextAssembly[];
  aiModels: AIModelBinding[];
  capabilityRefs: string[];
  roleRules: string[];
  industryRules: string[];
  donors?: DonorSource[];
  homeView?: string;
}
