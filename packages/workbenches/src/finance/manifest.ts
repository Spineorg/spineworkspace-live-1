import type { DomainManifest } from "../types";

export const financeManifest: DomainManifest = {
  id: "finance",
  title: "Finance Workbench",
  subdomain: "finance.spineworkspace.com",
  icon: "banknote",
  color: { hex: "#059669", cssVar: "--iw-finance" },
  canonicalDepartmentKey: "FINANCE",
  description:
    "Revenue tracking, expense management, invoicing, budgets, forecasting, and compliance.",
};
