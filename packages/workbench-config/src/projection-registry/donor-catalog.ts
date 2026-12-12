import type { DonorSource, ProjectionId, ViewKind, ViewManifest } from "./types";

type ViewSeed = readonly [
  path: string,
  label: string,
  kind?: ViewKind,
  entity?: string,
  icon?: string,
  group?: string,
];

const donor = (
  donorId: DonorSource["donorId"],
  repo: string,
  sourcePath: string,
  mode: DonorSource["mode"] = "direct"
): DonorSource => ({ donorId, repo, sourcePath, mode });

const DV = "components/domain-views";

const IW = {
  accountSuccess: donor(
    "iw-spine-network-mcp",
    "spineworkspace/iw-spine-network-mcp",
    `${DV}/account-success`
  ),
  bizops: donor("iw-spine-network-mcp", "spineworkspace/iw-spine-network-mcp", `${DV}/bizops`),
  finance: donor("iw-spine-network-mcp", "spineworkspace/iw-spine-network-mcp", `${DV}/finance`),
  itAdmin: donor("iw-spine-network-mcp", "spineworkspace/iw-spine-network-mcp", `${DV}/it-admin`),
  marketing: donor(
    "iw-spine-network-mcp",
    "spineworkspace/iw-spine-network-mcp",
    `${DV}/marketing`
  ),
  productEngineering: donor(
    "iw-spine-network-mcp",
    "spineworkspace/iw-spine-network-mcp",
    `${DV}/product-engineering`
  ),
  revops: donor("iw-spine-network-mcp", "spineworkspace/iw-spine-network-mcp", `${DV}/revops`),
  salesops: donor("iw-spine-network-mcp", "spineworkspace/iw-spine-network-mcp", `${DV}/sales`),
  service: donor("iw-spine-network-mcp", "spineworkspace/iw-spine-network-mcp", `${DV}/service`),
} as const;

const ACCOUNT_APP = donor(
  "account-success-app",
  "nirmalprice-netizen/account-success",
  "src/components/app/DepartmentWorkbench.tsx",
  "composed"
);
const TAS_APP = donor(
  "technical-account-success-app",
  "nirmalprice-netizen/technical-accountsuccess",
  "src/routes/_authenticated",
  "composed"
);
const BI_APP = donor(
  "business-intelligence-app",
  "NirmalPrinceJ/Business_Intelligence",
  "src/integrations/projectionSdk/manifests.ts",
  "composed"
);
const BOOK_APP = donor(
  "book-of-projects-app",
  "spineworkspace/org-mem.bookofprojects-spineworkspace",
  "src",
  "composed"
);
const BRAND_APP = donor("branding-app", "nirmalprice-netizen/branding", "app", "derived");
const REAL_NEXT = donor("real-next-app", "uploaded/real_next", "components/views", "composed");

const slugToTitle = (value: string) =>
  value
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");

function defaultsFor(kind: ViewKind) {
  switch (kind) {
    case "dashboard":
      return {
        metrics: [
          {
            id: "active",
            label: "Active",
            format: "number" as const,
            emphasis: "neutral" as const,
          },
          {
            id: "health",
            label: "Health",
            format: "score" as const,
            emphasis: "positive" as const,
          },
          {
            id: "attention",
            label: "Needs attention",
            format: "number" as const,
            emphasis: "attention" as const,
          },
          {
            id: "velocity",
            label: "Velocity",
            format: "percent" as const,
            emphasis: "positive" as const,
          },
        ],
        fields: [
          { id: "name", label: "Name", type: "text" as const },
          { id: "status", label: "Status", type: "status" as const },
          { id: "owner", label: "Owner", type: "owner" as const },
          { id: "updated", label: "Updated", type: "date" as const },
        ],
      };
    case "calendar":
      return {
        metrics: [
          { id: "scheduled", label: "Scheduled", format: "number" as const },
          { id: "thisWeek", label: "This week", format: "number" as const },
          {
            id: "atRisk",
            label: "At risk",
            format: "number" as const,
            emphasis: "attention" as const,
          },
        ],
        fields: [
          { id: "name", label: "Event", type: "text" as const },
          { id: "owner", label: "Owner", type: "owner" as const },
          { id: "date", label: "Date", type: "date" as const },
          { id: "status", label: "Status", type: "status" as const },
        ],
      };
    case "board":
      return {
        metrics: [
          { id: "open", label: "Open", format: "number" as const },
          { id: "inProgress", label: "In progress", format: "number" as const },
          {
            id: "blocked",
            label: "Blocked",
            format: "number" as const,
            emphasis: "attention" as const,
          },
          { id: "done", label: "Done", format: "number" as const, emphasis: "positive" as const },
        ],
        fields: [
          { id: "name", label: "Item", type: "text" as const },
          { id: "status", label: "Status", type: "status" as const },
          { id: "owner", label: "Owner", type: "owner" as const },
          { id: "score", label: "Score", type: "score" as const },
        ],
      };
    default:
      return {
        metrics: [
          { id: "total", label: "Total", format: "number" as const },
          {
            id: "healthy",
            label: "Healthy",
            format: "number" as const,
            emphasis: "positive" as const,
          },
          {
            id: "attention",
            label: "Needs attention",
            format: "number" as const,
            emphasis: "attention" as const,
          },
          { id: "coverage", label: "Coverage", format: "percent" as const },
        ],
        fields: [
          { id: "name", label: "Name", type: "text" as const },
          { id: "status", label: "Status", type: "status" as const },
          { id: "owner", label: "Owner", type: "owner" as const },
          { id: "score", label: "Score", type: "score" as const },
          { id: "updated", label: "Updated", type: "date" as const },
        ],
      };
  }
}

function view(source: DonorSource, seed: ViewSeed): ViewManifest {
  const [path, label, kind = "table", entity = slugToTitle(path), icon = "Grid", group = "Work"] =
    seed;
  const defaults = defaultsFor(kind);
  return {
    id: path,
    path,
    label,
    kind,
    entity,
    icon,
    group,
    description: `${label} operational surface for ${entity.toLowerCase()} context, signals, decisions, and governed actions.`,
    source: { ...source, sourceView: path },
    metrics: defaults.metrics,
    fields: defaults.fields,
    actions: [
      { id: "open", label: "Open", intent: "primary" },
      { id: "create", label: `Create ${entity}`, intent: "secondary" },
      { id: "propose", label: "Ask your Twin", intent: "secondary", requiresApproval: false },
    ],
    signals: [
      `${label} items requiring attention`,
      `Recent changes affecting ${entity.toLowerCase()}`,
      `Cross-system context available from Spine`,
    ],
    canvas: [
      { id: "metrics", type: "metric", title: `${label} metrics` },
      {
        id: "primary",
        type: kind === "dashboard" ? "chart" : "table",
        title: `${label} working set`,
      },
      { id: "signals", type: "signals", title: "Signals & attention" },
      { id: "timeline", type: "timeline", title: "Continuity timeline" },
      { id: "twin", type: "twin", title: "Twin context" },
    ],
  };
}

function catalog(source: DonorSource, seeds: readonly ViewSeed[]) {
  return seeds.map((seed) => view(source, seed));
}

const accountSuccess = catalog(IW.accountSuccess, [
  ["dashboard", "Account Success Overview", "dashboard", "Account Portfolio", "LayoutDashboard"],
  ["cs-today", "CS Today", "dashboard", "Account Work", "Zap"],
  ["cs-accounts-hub", "Accounts Hub", "dashboard", "Account", "Building2"],
  ["cs-account-detail", "Account 360", "canvas", "Account", "Building2"],
  ["cs-contacts", "Customer Contacts", "table", "Contact", "Users"],
  ["cs-meetings", "Customer Meetings", "calendar", "Meeting", "Calendar"],
  ["intelligence-center", "Intelligence Center", "dashboard", "Signal", "Brain"],
  ["accounts", "Accounts", "table", "Account", "Building2"],
  ["account-master", "Account Master", "table", "Account", "Database"],
  ["account-health", "Account Health", "dashboard", "Account Health", "Heart"],
  ["at-risk", "At-Risk Accounts", "table", "Account Risk", "AlertTriangle"],
  ["contacts", "Contacts", "table", "Contact", "Users"],
  ["account-team", "Account Team", "table", "Team Member", "Users2"],
  ["people-team", "People & Team", "table", "Stakeholder", "Users2"],
  ["renewals", "Renewals", "board", "Renewal", "RefreshCw"],
  ["success-plans", "Success Plans", "board", "Success Plan", "Target"],
  ["risk-matrix", "Risk Matrix", "dashboard", "Risk", "AlertTriangle"],
  ["risk-register", "Risk Register", "table", "Risk", "AlertTriangle"],
  ["engagement-log", "Engagement Log", "feed", "Engagement", "Activity"],
  ["meetings", "Meetings", "calendar", "Meeting", "Calendar"],
  ["initiatives", "Initiatives", "board", "Initiative", "Target"],
  ["strategic-objectives", "Strategic Objectives", "board", "Objective", "Target"],
  ["stakeholder-outcomes", "Stakeholder Outcomes", "table", "Outcome", "Award"],
  ["business-context", "Business Context", "canvas", "Business Context", "Brain"],
  ["projects", "Projects", "board", "Project", "FolderKanban"],
  ["tasks", "Tasks", "board", "Task", "ListTodo"],
  ["task-manager", "Task Manager", "board", "Task", "CheckSquare"],
  ["documents", "Documents", "table", "Document", "FileText"],
  ["capabilities", "Capabilities", "table", "Capability", "Zap"],
  ["platform-health", "Platform Health", "dashboard", "Platform Signal", "Activity"],
  ["value-streams", "Value Streams", "dashboard", "Value Stream", "Workflow"],
  ["insights", "Insights", "feed", "Insight", "Lightbulb"],
  ["company-growth", "Company Growth", "dashboard", "Growth Metric", "TrendingUp"],
  [
    "strategic-account-success",
    "Strategic Account Success",
    "canvas",
    "Strategic Account",
    "Crown",
  ],
  ["calendar", "Calendar", "calendar", "Calendar Event", "Calendar"],
] as const);

const bizops = catalog(IW.bizops, [
  [
    "dashboard",
    "Business Operations Overview",
    "dashboard",
    "Business Operation",
    "LayoutDashboard",
  ],
  ["bizops-today", "BizOps Today", "dashboard", "Operational Work", "Zap"],
  ["command-center", "Command Center", "dashboard", "Operational Signal", "Activity"],
  ["operations-center", "Operations Center", "dashboard", "Operation", "Cog"],
  ["strategic-hub", "Strategic Hub", "canvas", "Strategy", "Target"],
  ["strategy-leadership", "Strategy & Leadership", "canvas", "Strategy", "Crown"],
  ["sales-hub", "Sales Hub", "dashboard", "Revenue", "TrendingUp"],
  ["founder-ops", "Founder Ops", "dashboard", "Founder Operation", "Crown"],
  ["ceo", "CEO View", "dashboard", "Executive Metric", "Crown"],
  ["coo", "COO View", "dashboard", "Operational Metric", "Cog"],
  ["cio-cto", "CIO / CTO View", "dashboard", "Technology Metric", "Code"],
  ["business-intelligence", "Business Intelligence", "dashboard", "Metric", "BarChart3"],
  ["human-resources", "Human Resources", "table", "People", "Users"],
  ["legal-compliance", "Legal & Compliance", "table", "Control", "Shield"],
  ["knowledge-management", "Knowledge Management", "canvas", "Knowledge", "Library"],
  ["partnerships", "Partnerships", "table", "Partner", "Link2"],
  ["crm", "CRM", "table", "CRM Record", "Database"],
  ["accounts", "Accounts", "table", "Account", "Building2"],
  ["clients", "Clients", "table", "Client", "Users"],
  ["tasks", "Tasks", "board", "Task", "ListTodo"],
  ["calendar", "Calendar", "calendar", "Event", "Calendar"],
  ["documents", "Documents", "table", "Document", "FileText"],
  ["workflows", "Workflows", "board", "Workflow", "Workflow"],
  ["integrations", "Integrations", "table", "Integration", "Plug"],
  ["metrics", "Metrics", "dashboard", "Metric", "BarChart3"],
  ["analytics", "Analytics", "dashboard", "Metric", "LineChart"],
  ["governance", "Governance", "table", "Control", "Shield"],
  ["cockpit", "Executive Cockpit", "dashboard", "Executive Signal", "Crown"],
  ["data-sources", "Data Sources", "table", "Data Source", "Database"],
  ["iq-hub", "IQ Hub", "canvas", "Insight", "Brain"],
] as const);

const sales = catalog(IW.salesops, [
  ["dashboard", "Sales Overview", "dashboard", "Revenue Operation", "LayoutDashboard"],
  ["pipeline", "Pipeline", "board", "Opportunity", "TrendingUp"],
  ["deals", "Deals", "table", "Opportunity", "Target"],
  ["contacts", "Contacts", "table", "Contact", "Users"],
  ["activities", "Activities", "feed", "Sales Activity", "Activity"],
  ["sequences", "Sequences", "board", "Sequence", "Send"],
  ["analytics", "Sales Analytics", "dashboard", "Sales Metric", "LineChart"],
  ["sales-hub", "Sales Hub", "dashboard", "Sales Context", "Target"],
  ["clients", "Clients", "table", "Account", "Building2"],
  ["client-detail", "Client 360", "canvas", "Account", "Building2"],
  ["forecast", "Forecast", "dashboard", "Forecast", "BarChart3"],
  ["accounts", "Accounts", "table", "Account", "Building2"],
] as const);

const marketing = catalog(IW.marketing, [
  ["dashboard", "Marketing Overview", "dashboard", "Marketing Operation", "LayoutDashboard"],
  ["campaigns", "Campaigns", "board", "Campaign", "Megaphone"],
  ["leads", "Leads", "table", "Lead", "Users"],
  ["email", "Email", "table", "Email Campaign", "Mail"],
  ["social", "Social", "board", "Social Content", "Send"],
  ["blog", "Blog", "table", "Content", "FileText"],
  ["website", "Website", "dashboard", "Web Experience", "Layout"],
  ["forms", "Forms", "table", "Form", "CheckSquare"],
  ["attribution", "Attribution", "dashboard", "Attribution", "LineChart"],
  ["analytics", "Marketing Analytics", "dashboard", "Marketing Metric", "BarChart3"],
  ["content", "Content", "board", "Content", "FileText"],
] as const);

const finance = catalog(IW.finance, [
  ["dashboard", "Finance Overview", "dashboard", "Finance Metric", "LayoutDashboard"],
  ["revenue", "Revenue", "dashboard", "Revenue", "DollarSign"],
  ["expenses", "Expenses", "table", "Expense", "DollarSign"],
  ["invoices", "Invoices", "table", "Invoice", "FileText"],
  ["invoice-approvals", "Invoice Approvals", "board", "Invoice Approval", "CheckCircle"],
  ["reports", "Reports", "dashboard", "Finance Report", "BarChart3"],
  ["forecasting", "Forecasting", "dashboard", "Forecast", "TrendingUp"],
  ["budget", "Budget", "table", "Budget", "DollarSign"],
] as const);

const productEngineering = catalog(IW.productEngineering, [
  ["dashboard", "Product & Engineering Overview", "dashboard", "Delivery", "LayoutDashboard"],
  ["roadmap", "Roadmap", "board", "Roadmap Item", "Map"],
  ["features", "Features", "board", "Feature", "Package"],
  ["bugs", "Bugs", "board", "Bug", "AlertTriangle"],
  ["sprints", "Sprints", "board", "Sprint", "RefreshCw"],
  ["tasks", "Tasks", "board", "Engineering Task", "ListTodo"],
  ["releases", "Releases", "table", "Release", "Rocket"],
  ["incidents", "Incidents", "board", "Incident", "AlertTriangle"],
  ["feedback", "Feedback", "feed", "Feedback", "MessageSquare"],
  ["analytics", "Delivery Analytics", "dashboard", "Delivery Metric", "LineChart"],
  ["architecture", "Architecture", "canvas", "Architecture", "Layers"],
  ["data-flow", "Data Flow", "canvas", "Data Flow", "Share2"],
  ["projects", "Projects", "board", "Project", "FolderKanban"],
] as const);

const support = catalog(IW.service, [
  ["dashboard", "Support Overview", "dashboard", "Support Operation", "LayoutDashboard"],
  ["tickets", "Tickets", "board", "Ticket", "Ticket"],
  ["customers", "Customers", "table", "Customer", "Users"],
  ["knowledge", "Knowledge", "table", "Knowledge Article", "Library"],
  ["csat", "CSAT", "dashboard", "Satisfaction Metric", "Heart"],
  ["sla", "SLA", "dashboard", "SLA", "Clock"],
  ["analytics", "Support Analytics", "dashboard", "Support Metric", "LineChart"],
  ["sessions", "Sessions", "feed", "Support Session", "Activity"],
] as const);

const itAdmin = catalog(IW.itAdmin, [
  ["dashboard", "IT Operations Overview", "dashboard", "System", "LayoutDashboard"],
  ["systems", "Systems", "table", "System", "Database"],
  ["incidents", "Incidents", "board", "Incident", "AlertTriangle"],
  ["vulnerabilities", "Vulnerabilities", "table", "Vulnerability", "Shield"],
  ["certificates", "Certificates", "table", "Certificate", "Key"],
  ["licenses", "Licenses", "table", "License", "FileText"],
  ["admin", "Administration", "table", "Configuration", "Cog"],
  ["settings", "Settings", "table", "Setting", "Cog"],
  ["data-flow", "Data Flow", "canvas", "Data Flow", "Share2"],
] as const);

const _customerSuccess = catalog(IW.accountSuccess, [
  ["dashboard", "Customer Success Overview", "dashboard", "Customer Health", "LayoutDashboard"],
  ["accounts", "Accounts", "table", "Account", "Building2"],
  ["health", "Health Scores", "table", "Health Score", "Heart"],
  ["renewals", "Renewals", "table", "Renewal", "RefreshCw"],
  ["expansion", "Expansion", "table", "Expansion Opportunity", "TrendingUp"],
  ["tickets", "Support Tickets", "table", "Ticket", "MessageSquare"],
  ["feedback", "Feedback", "table", "Feedback", "Star"],
  ["playbooks", "Playbooks", "table", "Playbook", "BookOpen"],
] as const);

const businessops = catalog(IW.service, [
  ["dashboard", "Business Operations Overview", "dashboard", "Operation", "LayoutDashboard"],
  ["projects", "Projects", "table", "Project", "FolderOpen"],
  ["utilization", "Utilization", "dashboard", "Utilization", "Users"],
  ["sla", "SLAs", "table", "SLA", "Clock"],
  ["exceptions", "Exceptions", "table", "Exception", "AlertTriangle"],
  ["velocity", "Velocity", "dashboard", "Velocity", "Zap"],
  ["resources", "Resources", "table", "Resource", "Users"],
  ["initiatives", "Strategic Initiatives", "board", "Initiative", "Target"],
] as const);

const productengineering = catalog(IW.productEngineering, [
  [
    "dashboard",
    "Product Engineering Overview",
    "dashboard",
    "Product Engineering",
    "LayoutDashboard",
  ],
  ["roadmap", "Roadmap", "board", "Roadmap Item", "Map"],
  ["features", "Features", "table", "Feature", "Layers"],
  ["sprints", "Sprints", "board", "Sprint", "RefreshCw"],
  ["deployments", "Deployments", "table", "Deployment", "Rocket"],
  ["code-reviews", "Code Reviews", "board", "Code Review", "GitPullRequest"],
  ["releases", "Releases", "table", "Release", "Rocket"],
  ["adoption", "Adoption", "dashboard", "Adoption", "TrendingUp"],
  ["feedback", "Feedback", "table", "Feedback", "MessageSquare"],
] as const);

const revops = catalog(IW.bizops, [
  ["dashboard", "RevOps Overview", "dashboard", "Revenue Operation", "LayoutDashboard"],
  ["pipeline", "Pipeline", "table", "Deal", "GitBranch"],
  ["forecast", "Forecast", "dashboard", "Forecast", "TrendingUp"],
  ["quota", "Quota", "table", "Quota", "Target"],
  ["handoff", "Handoff", "table", "Handoff", "ArrowRightLeft"],
  ["health", "Health", "dashboard", "Health", "Activity"],
  ["attribution", "Revenue Attribution", "dashboard", "Attribution", "LineChart"],
  ["territories", "Territories", "table", "Territory", "Map"],
] as const);

const _people = catalog(IW.bizops, [
  ["dashboard", "People Overview", "dashboard", "People", "LayoutDashboard"],
  ["hiring", "Hiring", "table", "Candidate", "UserPlus"],
  ["onboarding", "Onboarding", "table", "Onboarding", "UserCheck"],
  ["performance", "Performance", "table", "Performance Review", "Star"],
  ["engagement", "Engagement", "dashboard", "Engagement", "Heart"],
  ["payroll", "Payroll & Compensation", "table", "Payroll", "DollarSign"],
  ["compliance", "HR Compliance", "table", "Compliance Policy", "Shield"],
  ["training", "Learning & Development", "table", "Course", "BookOpen"],
] as const);

const _projects = catalog(IW.service, [
  ["dashboard", "Projects Overview", "dashboard", "Project", "LayoutDashboard"],
  ["projects", "Projects", "table", "Project", "FolderOpen"],
  ["tasks", "Tasks", "table", "Task", "CheckSquare"],
  ["timeline", "Timeline", "calendar", "Milestone", "Calendar"],
  ["resources", "Resources", "table", "Resource", "Users"],
  ["budget", "Project Budget", "dashboard", "Budget", "DollarSign"],
  ["risks", "Project Risks", "table", "Risk", "AlertTriangle"],
  ["milestones", "Milestones", "board", "Milestone", "Target"],
] as const);

const legal = catalog(IW.bizops, [
  ["dashboard", "Legal Overview", "dashboard", "Legal", "LayoutDashboard"],
  ["contracts", "Contracts", "table", "Contract", "FileText"],
  ["compliance", "Compliance", "table", "Compliance", "Shield"],
  ["risk", "Risk", "table", "Risk", "AlertTriangle"],
  ["regulatory", "Regulatory", "table", "Regulation", "BookOpen"],
  ["ip-portfolio", "IP & Patents", "table", "Patent", "Layers"],
  ["disputes", "Disputes & Litigation", "board", "Dispute", "AlertCircle"],
  ["audits", "Legal Audits", "table", "Audit Record", "CheckSquare"],
] as const);

const _executive = catalog(IW.bizops, [
  ["dashboard", "Executive Overview", "dashboard", "Company Health", "LayoutDashboard"],
  ["okrs", "OKRs", "table", "OKR", "Target"],
  ["board", "Board", "table", "Board Package", "Users"],
  ["strategy", "Strategy", "canvas", "Strategy", "Compass"],
  ["company-health", "Company Health", "dashboard", "Company Health", "Activity"],
] as const);

const byPath = (items: ViewManifest[]) => new Map(items.map((item) => [item.path, item]));


function pick(source: ViewManifest[], paths: string[]) {
  const map = byPath(source);
  return paths.map((path) => map.get(path)).filter((item): item is ViewManifest => Boolean(item));
}

function withSource(items: ViewManifest[], source: DonorSource) {
  return items.map((item) => ({ ...item, source: { ...source, sourceView: item.path } }));
}

const founderops = [
  ...withSource(
    pick(bizops, [
      "command-center",
      "cockpit",
      "founder-ops",
      "strategic-hub",
      "strategy-leadership",
      "business-intelligence",
      "operations-center",
      "metrics",
      "analytics",
    ]),
    REAL_NEXT
  ),
  view(ACCOUNT_APP, ["company-health", "Company Health", "dashboard", "Company Metric", "Heart"]),
  view(ACCOUNT_APP, ["decisions", "Decisions", "feed", "Decision", "History"]),
  view(ACCOUNT_APP, ["commitments", "Commitments", "board", "Commitment", "CheckCircle"]),
  view(ACCOUNT_APP, ["risks", "Risks", "table", "Risk", "AlertTriangle"]),
  view(ACCOUNT_APP, ["initiatives", "Initiatives", "board", "Initiative", "Target"]),
];

const _engineering: ViewManifest[] = [
  ...withSource(
    pick(productEngineering, [
      "dashboard",
      "architecture",
      "data-flow",
      "projects",
      "sprints",
      "tasks",
      "releases",
      "incidents",
      "bugs",
      "analytics",
    ]),
    REAL_NEXT
  ),
  view(IW.itAdmin, [
    "platform-health",
    "Platform Health",
    "dashboard",
    "Platform Signal",
    "Activity",
  ]),
];

const technicalAccountSuccess = [
  view(TAS_APP, [
    "dashboard",
    "Technical Account Success Overview",
    "dashboard",
    "Technical Account",
    "LayoutDashboard",
  ]),
  view(TAS_APP, ["accounts", "Accounts", "table", "Account", "Building2"]),
  view(TAS_APP, ["account-detail", "Technical Account 360", "canvas", "Account", "Building2"]),
  view(TAS_APP, [
    "implementation-health",
    "Implementation Health",
    "dashboard",
    "Implementation",
    "Heart",
  ]),
  view(TAS_APP, ["integration-health", "Integration Health", "dashboard", "Integration", "Plug"]),
  view(TAS_APP, [
    "technical-reviews",
    "Technical Reviews",
    "calendar",
    "Technical Review",
    "Calendar",
  ]),
  view(TAS_APP, ["escalations", "Escalations", "board", "Escalation", "AlertTriangle"]),
  view(TAS_APP, ["risks", "Technical Risks", "table", "Technical Risk", "AlertTriangle"]),
  view(TAS_APP, ["adoption", "Adoption", "dashboard", "Adoption Metric", "TrendingUp"]),
  view(TAS_APP, ["milestones", "Milestones", "board", "Milestone", "Target"]),
  view(TAS_APP, ["architecture", "Customer Architecture", "canvas", "Architecture", "Layers"]),
  view(TAS_APP, [
    "success-plan",
    "Technical Success Plan",
    "board",
    "Technical Success Plan",
    "CheckCircle",
  ]),
];

const businessIntelligence = [
  view(BI_APP, [
    "command-center",
    "BI Command Center",
    "dashboard",
    "Business Metric",
    "BarChart3",
  ]),
  view(BI_APP, [
    "dashboard",
    "Business Intelligence",
    "dashboard",
    "Business Metric",
    "LayoutDashboard",
  ]),
  view(BI_APP, ["metrics", "Metrics", "dashboard", "Metric", "BarChart3"]),
  view(BI_APP, ["analytics", "Analytics", "dashboard", "Metric", "LineChart"]),
  view(BI_APP, ["data-sources", "Data Sources", "table", "Data Source", "Database"]),
  view(BI_APP, ["iq-hub", "IQ Hub", "canvas", "Insight", "Brain"]),
  view(BI_APP, ["reports", "Reports", "table", "Report", "FileText"]),
  view(BI_APP, ["forecast", "Forecast", "dashboard", "Forecast", "TrendingUp"]),
  view(BI_APP, ["benchmarks", "Benchmarks", "dashboard", "Benchmark", "Target"]),
  view(BI_APP, ["insights", "Insights", "feed", "Insight", "Lightbulb"]),
  view(BI_APP, ["cohorts", "Cohorts", "dashboard", "Cohort", "Users"]),
  view(BI_APP, ["executive-summary", "Executive Summary", "canvas", "Executive Summary", "Crown"]),
  view(BI_APP, ["signal-explorer", "Signal Explorer", "feed", "Signal", "Activity"]),
];

const campaigns = [
  view(IW.marketing, ["campaigns", "Campaigns", "board", "Campaign", "Megaphone"]),
  view(IW.marketing, ["content", "Content", "board", "Content", "FileText"]),
  view(IW.marketing, ["audiences", "Audiences", "table", "Audience Segment", "Users"]),
  view(IW.marketing, ["attribution", "Attribution", "dashboard", "Attribution", "LineChart"]),
  view(IW.marketing, ["experiments", "Experiments", "board", "Experiment", "Target"]),
  view(IW.marketing, ["email", "Email", "table", "Email Campaign", "Mail"]),
  view(IW.marketing, ["social", "Social", "board", "Social Content", "Send"]),
  view(IW.marketing, ["forms", "Forms", "table", "Form", "CheckSquare"]),
  view(IW.marketing, [
    "analytics",
    "Campaign Analytics",
    "dashboard",
    "Campaign Metric",
    "BarChart3",
  ]),
  view(IW.marketing, ["calendar", "Campaign Calendar", "calendar", "Campaign Event", "Calendar"]),
  view(IW.marketing, ["assets", "Campaign Assets", "table", "Asset", "Image"]),
  view(IW.marketing, ["approvals", "Campaign Approvals", "board", "Approval", "CheckCircle"]),
];

const knowledgeManagement = [
  view(BOOK_APP, ["knowledge-home", "Knowledge Home", "dashboard", "Knowledge", "Library"]),
  view(BOOK_APP, ["knowledge-base", "Knowledge Base", "table", "Knowledge Item", "Library"]),
  view(BOOK_APP, ["book-of-projects", "Book of Projects", "canvas", "Project Memory", "BookOpen"]),
  view(BOOK_APP, ["episodes", "Episodes", "feed", "Episode", "History"]),
  view(BOOK_APP, ["decisions", "Decisions", "feed", "Decision", "CheckCircle"]),
  view(BOOK_APP, ["commitments", "Commitments", "board", "Commitment", "CheckSquare"]),
  view(BOOK_APP, ["learnings", "Learnings", "feed", "Learning", "Lightbulb"]),
  view(BOOK_APP, ["facts", "Facts", "table", "Fact", "Database"]),
  view(BOOK_APP, ["doctrine", "Doctrine", "table", "Doctrine", "Shield"]),
  view(BOOK_APP, ["search", "Knowledge Search", "table", "Knowledge Result", "Search"]),
  view(BOOK_APP, ["triage", "Knowledge Triage", "board", "Knowledge Candidate", "CheckSquare"]),
  view(BOOK_APP, ["activity", "Knowledge Activity", "feed", "Knowledge Event", "Activity"]),
];

const content = catalog(IW.marketing, [
  ["dashboard", "Content Overview", "dashboard", "Content", "LayoutDashboard"],
  ["articles", "Articles", "table", "Article", "FileText"],
  ["calendar", "Content Calendar", "calendar", "Content Event", "Calendar"],
  ["analytics", "Content Analytics", "dashboard", "Content Metric", "BarChart3"],
  ["drafts", "Drafts & Revisions", "table", "Draft", "FileText"],
  ["assets", "Media Assets", "table", "Media Asset", "Image"],
  ["distribution", "Distribution Channels", "table", "Channel", "Send"],
  ["approvals", "Editorial Approvals", "board", "Content Approval", "CheckCircle"],
] as const);

const service = catalog(IW.service, [
  ["dashboard", "Service Overview", "dashboard", "Service", "LayoutDashboard"],
  ["tickets", "Tickets", "board", "Ticket", "Ticket"],
  ["customers", "Customers", "table", "Customer", "Users"],
  ["knowledge", "Knowledge", "table", "Knowledge Article", "Library"],
  ["csat", "CSAT", "dashboard", "Satisfaction Metric", "Heart"],
  ["sla", "SLA Performance", "table", "SLA Policy", "Clock"],
  ["escalations", "Escalations", "board", "Escalation", "AlertTriangle"],
  ["agents", "Agent Performance", "table", "Agent Metric", "Users"],
] as const);

const personal = catalog(IW.bizops, [
  ["dashboard", "Personal Overview", "dashboard", "Personal", "LayoutDashboard"],
  ["tasks", "Tasks", "board", "Task", "CheckSquare"],
  ["notes", "Notes", "canvas", "Note", "StickyNote"],
  ["calendar", "Calendar", "calendar", "Event", "Calendar"],
  ["focus", "Focus Sessions", "dashboard", "Focus Session", "Clock"],
  ["goals", "Personal Goals", "table", "Personal Goal", "Target"],
  ["bookmarks", "Saved Resources", "table", "Resource", "Bookmark"],
  ["journal", "Daily Journal", "feed", "Journal Entry", "BookOpen"],
] as const);

const humanresources = catalog(IW.bizops, [
  ["dashboard", "HR Overview", "dashboard", "HR", "LayoutDashboard"],
  ["employees", "Employees", "table", "Employee", "Users"],
  ["positions", "Open Positions", "board", "Position", "Briefcase"],
  ["benefits", "Benefits", "table", "Benefit", "Heart"],
  ["onboarding", "Onboarding Workflows", "table", "Onboarding Plan", "UserCheck"],
  ["performance", "Performance Reviews", "table", "Review", "Star"],
  ["payroll", "Payroll & Compensation", "table", "Payroll", "DollarSign"],
  ["compliance", "HR Compliance", "table", "Compliance Policy", "Shield"],
] as const);

const brandstore = [
  view(BRAND_APP, ["brand-home", "Brand Home", "dashboard", "Brand Asset", "Palette"]),
  view(BRAND_APP, ["brand-system", "Brand System", "canvas", "Brand System", "Palette"]),
  view(BRAND_APP, ["logo-system", "Logo System", "canvas", "Logo Asset", "Image"]),
  view(BRAND_APP, ["colors", "Colors", "canvas", "Brand Color", "Palette"]),
  view(BRAND_APP, ["typography", "Typography", "canvas", "Typography", "FileText"]),
  view(BRAND_APP, ["asset-library", "Asset Library", "table", "Brand Asset", "Image"]),
  view(BRAND_APP, ["templates", "Templates", "table", "Brand Template", "Layout"]),
  view(BRAND_APP, ["guidelines", "Guidelines", "table", "Brand Guideline", "BookOpen"]),
  view(BRAND_APP, ["requests", "Brand Requests", "board", "Brand Request", "Send"]),
  view(BRAND_APP, ["approvals", "Brand Approvals", "board", "Approval", "CheckCircle"]),
  view(BRAND_APP, ["usage", "Brand Usage", "dashboard", "Brand Usage", "BarChart3"]),
];

const orgmemory = [
  view(BOOK_APP, ["overview", "Org Memory", "dashboard", "Continuity Record", "BookOpen"]),
  view(BOOK_APP, ["episodes", "Episodes", "feed", "Episode", "History"]),
  view(BOOK_APP, ["decisions", "Decisions", "feed", "Decision", "CheckCircle"]),
  view(BOOK_APP, ["commitments", "Commitments", "board", "Commitment", "CheckSquare"]),
  view(BOOK_APP, ["learnings", "Learnings", "feed", "Learning", "Lightbulb"]),
  view(BOOK_APP, ["facts", "Facts", "table", "Fact", "Database"]),
  view(BOOK_APP, ["doctrines", "Doctrines", "table", "Doctrine", "Shield"]),
  view(BOOK_APP, ["patterns", "Patterns", "table", "Pattern", "Layers"]),
  view(BOOK_APP, ["evolution", "Evolution", "feed", "Record Version", "RefreshCw"]),
  view(BOOK_APP, ["triage", "Triage", "board", "Record Candidate", "CheckSquare"]),
  view(BOOK_APP, ["entity-links", "Entity Links", "canvas", "Entity Relationship", "Link2"]),
  view(BOOK_APP, ["governance", "Governance", "table", "Governance Rule", "Shield"]),
];

const ops = [
  view(IW.itAdmin, [
    "command-center",
    "Ops Command Center",
    "dashboard",
    "Operational Signal",
    "Terminal",
  ]),
  view(IW.itAdmin, [
    "platform-health",
    "Platform Health",
    "dashboard",
    "Platform Signal",
    "Activity",
  ]),
  ...itAdmin.filter((item) => item.path !== "dashboard"),
  view(REAL_NEXT, ["deployments", "Deployments", "table", "Deployment", "Rocket"]),
  view(REAL_NEXT, ["observability", "Observability", "dashboard", "Telemetry", "Eye"]),
  view(REAL_NEXT, ["runbooks", "Runbooks", "table", "Runbook", "BookOpen"]),
  view(REAL_NEXT, ["changes", "Changes", "feed", "Change", "History"]),
  view(REAL_NEXT, ["release-control", "Release Control", "board", "Release", "Rocket"]),
];

export const PROJECTION_DONORS: Partial<Record<ProjectionId, DonorSource[]>> = {
  founder: [IW.bizops, ACCOUNT_APP, REAL_NEXT, BI_APP],
  founderops: [IW.bizops, ACCOUNT_APP, REAL_NEXT, BI_APP],
  sales: [IW.salesops, ACCOUNT_APP],
  "account-success": [IW.accountSuccess, ACCOUNT_APP, REAL_NEXT],
  "technical-account-success": [TAS_APP, IW.accountSuccess, IW.itAdmin, REAL_NEXT],
  businessops: [IW.service, ACCOUNT_APP],
  operations: [IW.service, ACCOUNT_APP],
  finance: [IW.finance, ACCOUNT_APP],
  revops: [IW.bizops, ACCOUNT_APP],
  marketing: [IW.marketing, REAL_NEXT],
  content: [IW.marketing, REAL_NEXT],
  service: [IW.service, ACCOUNT_APP],
  productengineering: [IW.productEngineering, REAL_NEXT],
  personal: [IW.bizops, ACCOUNT_APP],
  humanresources: [IW.bizops, ACCOUNT_APP],
  legal: [IW.bizops, ACCOUNT_APP],
  support: [IW.service, ACCOUNT_APP],
  ops: [IW.itAdmin, IW.bizops, REAL_NEXT],
  brandstore: [BRAND_APP],
  orgmemory: [BOOK_APP],
  "business-intelligence": [BI_APP],
  "book-of-records": [BOOK_APP],
  campaigns: [IW.marketing, REAL_NEXT],
  "knowledge-management": [BOOK_APP],
};

export const DONOR_VIEW_CATALOG: Partial<Record<ProjectionId, ViewManifest[]>> = {
  founder: founderops,
  founderops,
  sales,
  "account-success": accountSuccess,
  "technical-account-success": technicalAccountSuccess,
  businessops,
  operations: businessops,
  finance,
  revops,
  marketing,
  content,
  service,
  productengineering,
  personal,
  humanresources,
  legal,
  support,
  ops,
  brandstore,
  orgmemory,
  "business-intelligence": businessIntelligence,
  "book-of-records": orgmemory,
  campaigns,
  "knowledge-management": knowledgeManagement,
};

export function getDonorViews(id: ProjectionId): ViewManifest[] {
  return DONOR_VIEW_CATALOG[id] ?? [];
}

export function getProjectionDonors(id: ProjectionId): DonorSource[] {
  return PROJECTION_DONORS[id] ?? [];
}

/** Preserved design candidates only; these are not registered routes or grants. */
export const UNADMITTED_DONOR_VIEW_CATALOG = {
  customerSuccess: _customerSuccess,
  people: _people,
  projects: _projects,
  executive: _executive,
  engineering: _engineering,
} satisfies Record<string, ViewManifest[]>;
