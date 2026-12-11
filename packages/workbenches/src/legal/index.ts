import type { DomainWorkbenchDefinition } from "../types";

/** Legal & Compliance (D12). */
export const legalWorkbench: DomainWorkbenchDefinition = {
  manifest: {
    id: "legal",
    title: "Legal & Compliance Workbench",
    subdomain: "legal.spineworkspace.com",
    icon: "scale",
    color: { hex: "#0EA5E9", cssVar: "--iw-legal" },
    canonicalDepartmentKey: "LEGAL",
    description: "Contracts, obligations, renewals, regulatory evidence and legal risk.",
  },
  views: [
    {
      id: "legal-contracts",
      label: "Contracts",
      path: "/contracts",
      kind: "table",
      entity: "contract",
      description: "Every agreement in force, its parties, term, value and renewal window.",
      componentRef: "legal.contracts",
      componentExport: "LegalContracts",
      importPath: "@spineworkspace/workbenches/legal",
      requiredPermissions: ["legal.read"],
    },
    {
      id: "legal-obligations",
      label: "Obligations & Evidence",
      path: "/obligations",
      kind: "board",
      entity: "obligation",
      description: "Regulatory and contractual obligations with the evidence that satisfies each one.",
      componentRef: "legal.obligations",
      componentExport: "LegalObligations",
      importPath: "@spineworkspace/workbenches/legal",
      requiredPermissions: ["legal.read"],
    },
  ],
  entities: [
    {
      type: "contract",
      label: "Contract",
      pluralLabel: "Contracts",
      primaryField: "title",
      statusField: "status",
      ownerField: "counsel_id",
      fields: [
        { id: "title", label: "Title", type: "string" },
        { id: "counterparty", label: "Counterparty", type: "string" },
        { id: "value", label: "Value", type: "currency" },
        { id: "renewal_date", label: "Renewal", type: "date" },
        { id: "status", label: "Status", type: "enum", enumValues: ["draft", "in_force", "expired", "terminated"] },
      ],
    },
    {
      type: "obligation",
      label: "Obligation",
      pluralLabel: "Obligations",
      primaryField: "name",
      statusField: "state",
      ownerField: "owner_id",
      fields: [
        { id: "name", label: "Obligation", type: "string" },
        { id: "authority", label: "Authority", type: "string" },
        { id: "due_date", label: "Due", type: "date" },
        { id: "state", label: "State", type: "enum", enumValues: ["open", "evidenced", "overdue", "waived"] },
      ],
    },
  ],
  kpis: [
    { id: "contracts_expiring", label: "Contracts expiring in 90 days", unit: "count", source: "legal.contract", trendDirection: "down_is_good" },
    { id: "obligations_evidenced", label: "Obligations evidenced", unit: "percentage", source: "legal.obligation", trendDirection: "up_is_good" },
    { id: "overdue_obligations", label: "Overdue obligations", unit: "count", source: "legal.obligation", trendDirection: "down_is_good", thresholds: { warning: 1, critical: 3 } },
  ],
  signals: [
    {
      id: "legal.renewal_window",
      label: "Renewal window opened",
      severity: "medium",
      source: "legal.contract",
      description: "A contract entered its renewal notice period.",
      autoTriage: true,
    },
  ],
  capabilities: [
    {
      id: "legal.contract.update_term",
      label: "Update contract term",
      description: "Writes a term change back to the contract system of record.",
      plane: "tool",
      governancePolicy: "approval_required",
    },
  ],
  roles: [
    { roleId: "counsel", label: "Counsel", permissions: ["legal.read", "legal.write"], defaultViews: ["legal-contracts", "legal-obligations"] },
    { roleId: "compliance-officer", label: "Compliance officer", permissions: ["legal.read"], defaultViews: ["legal-obligations"] },
  ],
  twins: [
    {
      id: "legal-twin",
      label: "Legal Twin",
      description: "Reads permitted contract and obligation context; never drafts a binding change without approval.",
      model: "governed-router",
      autonomy: "supervised",
      skills: ["legal.renewals.summarize", "legal.obligations.status"],
    },
  ],
  workflows: [
    {
      id: "legal.renewal_review",
      label: "Renewal review",
      description: "Opens a review task when a renewal window begins.",
      trigger: "signal",
      capabilityRef: "legal.contract.update_term",
      governancePolicy: "approval_required",
    },
  ],
};
